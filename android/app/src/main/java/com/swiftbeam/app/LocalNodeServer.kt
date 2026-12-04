package com.swiftbeam.app

import android.content.Context
import android.net.wifi.WifiManager
import android.os.Build
import android.util.Base64
import org.json.JSONArray
import org.json.JSONObject
import java.io.BufferedInputStream
import java.io.ByteArrayOutputStream
import java.io.DataInputStream
import java.io.File
import java.io.FileInputStream
import java.io.InputStream
import java.io.OutputStream
import java.io.RandomAccessFile
import java.net.DatagramPacket
import java.net.Inet4Address
import java.net.InetAddress
import java.net.InetSocketAddress
import java.net.MulticastSocket
import java.net.NetworkInterface
import java.net.ServerSocket
import java.net.Socket
import java.net.URLConnection
import java.net.URLEncoder
import java.security.MessageDigest
import java.util.UUID
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.Executors
import java.util.concurrent.ScheduledExecutorService
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicBoolean

class LocalNodeServer(private val context: Context) {

    companion object {
        private const val UDP_MULTICAST_ADDR = "239.255.42.99"
        private const val UDP_PORT = 53318
        private const val WS_GUID = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11"
    }

    private data class WsClient(
        val socket: Socket,
        val output: OutputStream,
        @Volatile var peerId: String? = null,
        @Volatile var roomId: String = "local-wifi"
    ) {
        private val sendLock = Any()

        fun sendText(text: String) {
            val payload = text.toByteArray(Charsets.UTF_8)
            sendFrame(0x1, payload)
        }

        fun sendPong(payload: ByteArray) {
            sendFrame(0xA, payload)
        }

        private fun sendFrame(opcode: Int, payload: ByteArray) {
            synchronized(sendLock) {
                try {
                    val header = ByteArrayOutputStream()
                    header.write(0x80 or (opcode and 0x0F))
                    val len = payload.size
                    when {
                        len <= 125 -> header.write(len)
                        len <= 65535 -> {
                            header.write(126)
                            header.write((len shr 8) and 0xFF)
                            header.write(len and 0xFF)
                        }
                        else -> {
                            header.write(127)
                            val longLen = len.toLong()
                            for (i in 7 downTo 0) {
                                header.write(((longLen shr (i * 8)) and 0xFF).toInt())
                            }
                        }
                    }
                    output.write(header.toByteArray())
                    output.write(payload)
                    output.flush()
                } catch (_: Exception) {
                }
            }
        }
    }

    private data class PeerRecord(
        val id: String,
        val alias: String,
        val code: String,
        val deviceType: String,
        val os: String,
        val roomId: String,
        val lanIps: List<String>,
        val port: Int,
        val directUrl: String?,
        val source: String,
        @Volatile var lastSeen: Long,
        val wsClient: WsClient? = null
    ) {
        fun toJson(): JSONObject {
            val obj = JSONObject()
            obj.put("id", id)
            obj.put("alias", alias)
            obj.put("code", code)
            obj.put("deviceType", deviceType)
            obj.put("os", os)
            obj.put("roomId", roomId)
            val arr = JSONArray()
            lanIps.forEach { arr.put(it) }
            obj.put("lanIps", arr)
            obj.put("port", port)
            if (directUrl != null) obj.put("directUrl", directUrl)
            obj.put("source", source)
            obj.put("lastSeen", lastSeen)
            return obj
        }
    }

    private data class TransferFileRecord(
        val fileId: String,
        val name: String,
        val size: Long,
        val mimeType: String,
        val diskFile: File,
        @Volatile var bytesWritten: Long = 0L,
        @Volatile var completed: Boolean = false
    )

    private data class TransferSession(
        val transferId: String,
        val senderId: String,
        val targetId: String,
        val dirFile: File,
        val files: ConcurrentHashMap<String, TransferFileRecord>,
        val createdAt: Long = System.currentTimeMillis(),
        @Volatile var completed: Boolean = false
    )

    private val running = AtomicBoolean(false)
    private val nodeId = "android-${UUID.randomUUID().toString().take(8)}"
    private val wsPeers = ConcurrentHashMap<String, PeerRecord>()
    private val udpLanPeers = ConcurrentHashMap<String, PeerRecord>()
    private val transfers = ConcurrentHashMap<String, TransferSession>()

    private val workerPool = Executors.newCachedThreadPool()
    private var scheduler: ScheduledExecutorService? = null
    private var serverSocket: ServerSocket? = null
    private var udpSocket: MulticastSocket? = null
    private var multicastLock: WifiManager.MulticastLock? = null

    @Volatile
    var localPort: Int = 3000
        private set

    @Volatile
    private var udpDiscoveryActive: Boolean = false

    private val transferRoot: File by lazy {
        File(context.cacheDir, "swiftbeam-transfers").apply { mkdirs() }
    }

    fun start(): Int {
        if (!running.compareAndSet(false, true)) return localPort

        val ss = try {
            ServerSocket().apply {
                reuseAddress = true
                bind(InetSocketAddress("0.0.0.0", 3000))
            }
        } catch (_: Exception) {
            ServerSocket().apply {
                reuseAddress = true
                bind(InetSocketAddress("0.0.0.0", 0))
            }
        }
        serverSocket = ss
        localPort = ss.localPort

        // Accept HTTP + WebSocket connections
        Thread({
            while (running.get() && !ss.isClosed) {
                try {
                    val client = ss.accept()
                    workerPool.execute { handleClientSocket(client) }
                } catch (_: Exception) {
                }
            }
        }, "SwiftBeam-HTTP").start()

        startUdpDiscovery()
        return localPort
    }

    fun stop() {
        running.set(false)
        try {
            scheduler?.shutdownNow()
        } catch (_: Exception) {
        }
        try {
            serverSocket?.close()
        } catch (_: Exception) {
        }
        try {
            udpSocket?.close()
        } catch (_: Exception) {
        }
        try {
            if (multicastLock?.isHeld == true) multicastLock?.release()
        } catch (_: Exception) {
        }
        workerPool.shutdownNow()
    }

    fun triggerDiscoveryNow() {
        workerPool.execute {
            broadcastUdpBeacon()
            broadcastDiscoverProbe()
        }
    }

    fun getPrimaryLanIp(): String {
        return getLanInterfaceInfos().firstOrNull()?.address ?: "0.0.0.0"
    }

    private data class LanIface(
        val address: String,
        val broadcast: String,
        val netIface: NetworkInterface
    )

    private fun getLanInterfaceInfos(): List<LanIface> {
        val list = mutableListOf<LanIface>()
        try {
            val ifaces = NetworkInterface.getNetworkInterfaces()
            while (ifaces.hasMoreElements()) {
                val iface = ifaces.nextElement()
                if (!iface.isUp || iface.isLoopback) continue
                for (ifAddr in iface.interfaceAddresses) {
                    val addr = ifAddr.address
                    if (addr is Inet4Address && !addr.isLoopbackAddress) {
                        val ip = addr.hostAddress ?: continue
                        if (ip.startsWith("169.254.")) continue
                        val bcast = ifAddr.broadcast?.hostAddress ?: "255.255.255.255"
                        list.add(LanIface(ip, bcast, iface))
                    }
                }
            }
        } catch (_: Exception) {
        }
        // Prioritize 192.168.* and 10.* Wi-Fi subnets
        return list.sortedByDescending {
            when {
                it.address.startsWith("192.168.") -> 3
                it.address.startsWith("10.") -> 2
                else -> 1
            }
        }
    }

    private fun startUdpDiscovery() {
        try {
            val wifi = context.applicationContext.getSystemService(Context.WIFI_SERVICE) as WifiManager
            multicastLock = wifi.createMulticastLock("SwiftBeamMulticast").apply {
                setReferenceCounted(true)
                acquire()
            }
        } catch (_: Exception) {
        }

        val sock = try {
            MulticastSocket(null).apply {
                reuseAddress = true
                broadcast = true
                bind(InetSocketAddress(UDP_PORT))
            }
        } catch (_: Exception) {
            try {
                MulticastSocket().apply {
                    reuseAddress = true
                    broadcast = true
                }
            } catch (_: Exception) {
                null
            }
        }

        if (sock == null) {
            udpDiscoveryActive = false
            return
        }

        udpSocket = sock
        try {
            val group = InetAddress.getByName(UDP_MULTICAST_ADDR)
            for (iface in getLanInterfaceInfos()) {
                try {
                    sock.joinGroup(InetSocketAddress(group, UDP_PORT), iface.netIface)
                } catch (_: Exception) {
                }
            }
            try {
                @Suppress("DEPRECATION")
                sock.joinGroup(group)
            } catch (_: Exception) {
            }
            udpDiscoveryActive = true
        } catch (_: Exception) {
            udpDiscoveryActive = true // Subnet broadcast still active
        }

        // UDP receive loop
        Thread({
            val buf = ByteArray(16384)
            while (running.get() && !sock.isClosed) {
                try {
                    val packet = DatagramPacket(buf, buf.size)
                    sock.receive(packet)
                    val raw = String(packet.data, 0, packet.length, Charsets.UTF_8)
                    val data = JSONObject(raw)
                    if (data.optString("nodeId") == nodeId) continue

                    val magic = data.optString("magic")
                    if (magic == "SWIFTBEAM_DISCOVER") {
                        val reply = buildBeaconBytes() ?: continue
                        val targetPort = if (packet.port > 0) packet.port else UDP_PORT
                        try {
                            sock.send(DatagramPacket(reply, reply.size, packet.address, targetPort))
                        } catch (_: Exception) {
                        }
                        continue
                    }

                    if (magic != "SWIFTBEAM_V1") continue
                    val remoteIp = packet.address?.hostAddress ?: data.optString("lanIp")
                    if (remoteIp.isNullOrBlank()) continue
                    val remotePort = data.optInt("port", 3000)
                    val peersArr = data.optJSONArray("peers") ?: continue
                    val touchedRooms = HashSet<String>()

                    for (i in 0 until peersArr.length()) {
                        val p = peersArr.optJSONObject(i) ?: continue
                        val pid = p.optString("id")
                        if (pid.isBlank() || wsPeers.containsKey(pid)) continue
                        val roomId = p.optString("roomId", "local-wifi")
                        udpLanPeers[pid] = PeerRecord(
                            id = pid,
                            alias = p.optString("alias", "LAN Device"),
                            code = p.optString("code", "#00"),
                            deviceType = p.optString("deviceType", "desktop"),
                            os = p.optString("os", "LAN"),
                            roomId = roomId,
                            lanIps = listOf(remoteIp),
                            port = remotePort,
                            directUrl = "http://$remoteIp:$remotePort",
                            source = "udp-lan",
                            lastSeen = System.currentTimeMillis()
                        )
                        touchedRooms.add(roomId)
                    }

                    touchedRooms.forEach { broadcastPeersForRoom(it) }
                } catch (_: Exception) {
                }
            }
        }, "SwiftBeam-UDP").start()

        var tick = 0
        scheduler = Executors.newSingleThreadScheduledExecutor().apply {
            scheduleAtFixedRate({
                if (!running.get()) return@scheduleAtFixedRate
                tick++
                broadcastUdpBeacon()
                if (udpLanPeers.isEmpty() || tick % 3 == 0) {
                    broadcastDiscoverProbe()
                }
            }, 0, 1200, TimeUnit.MILLISECONDS)
        }
    }

    private fun buildBeaconBytes(): ByteArray? {
        val ifaces = getLanInterfaceInfos()
        val primaryIp = ifaces.firstOrNull()?.address ?: return null
        val peersArr = JSONArray()
        for (p in wsPeers.values) {
            val obj = JSONObject()
            obj.put("id", p.id)
            obj.put("alias", p.alias)
            obj.put("code", p.code)
            obj.put("deviceType", p.deviceType)
            obj.put("os", p.os)
            obj.put("roomId", p.roomId)
            peersArr.put(obj)
        }

        val payload = JSONObject()
        payload.put("magic", "SWIFTBEAM_V1")
        payload.put("nodeId", nodeId)
        payload.put("port", localPort)
        payload.put("lanIp", primaryIp)
        payload.put("peers", peersArr)
        return payload.toString().toByteArray(Charsets.UTF_8)
    }

    private fun sendUdpToAllTargets(bytes: ByteArray) {
        val sock = udpSocket ?: return
        if (!udpDiscoveryActive || sock.isClosed) return

        val targets = LinkedHashSet<String>()
        targets.add(UDP_MULTICAST_ADDR)
        targets.add("255.255.255.255")
        getLanInterfaceInfos().forEach { targets.add(it.broadcast) }

        for (target in targets) {
            try {
                val addr = InetAddress.getByName(target)
                sock.send(DatagramPacket(bytes, bytes.size, addr, UDP_PORT))
            } catch (_: Exception) {
            }
        }
    }

    private fun broadcastUdpBeacon() {
        val bytes = buildBeaconBytes() ?: return
        sendUdpToAllTargets(bytes)
    }

    private fun broadcastDiscoverProbe() {
        val probe = JSONObject()
        probe.put("magic", "SWIFTBEAM_DISCOVER")
        probe.put("nodeId", nodeId)
        probe.put("port", localPort)
        sendUdpToAllTargets(probe.toString().toByteArray(Charsets.UTF_8))
    }

    private fun serializePeersForRoom(roomId: String): JSONArray {
        val now = System.currentTimeMillis()
        val arr = JSONArray()
        for (peer in wsPeers.values) {
            if (peer.roomId == roomId) {
                arr.put(peer.toJson())
            }
        }
        val it = udpLanPeers.entries.iterator()
        while (it.hasNext()) {
            val entry = it.next()
            if (now - entry.value.lastSeen > 7000L) {
                it.remove()
                continue
            }
            if (entry.value.roomId == roomId && !wsPeers.containsKey(entry.value.id)) {
                arr.put(entry.value.toJson())
            }
        }
        return arr
    }

    private fun broadcastPeersForRoom(roomId: String) {
        val msg = JSONObject()
        msg.put("type", "peers:update")
        msg.put("peers", serializePeersForRoom(roomId))
        val text = msg.toString()
        for (peer in wsPeers.values) {
            if (peer.roomId == roomId) {
                peer.wsClient?.sendText(text)
            }
        }
    }

    private fun forwardToPeer(targetId: String, message: JSONObject): Boolean {
        val wsTarget = wsPeers[targetId]
        if (wsTarget?.wsClient != null) {
            wsTarget.wsClient.sendText(message.toString())
            return true
        }
        val udpTarget = udpLanPeers[targetId]
        val directUrl = udpTarget?.directUrl
        if (!directUrl.isNullOrBlank()) {
            return try {
                val url = java.net.URL("$directUrl/api/lan-signal")
                val conn = (url.openConnection() as java.net.HttpURLConnection).apply {
                    requestMethod = "POST"
                    connectTimeout = 4000
                    readTimeout = 4000
                    doOutput = true
                    setRequestProperty("Content-Type", "application/json")
                }
                val body = JSONObject(message.toString())
                body.put("targetId", targetId)
                conn.outputStream.use { it.write(body.toString().toByteArray(Charsets.UTF_8)) }
                val code = conn.responseCode
                conn.disconnect()
                code in 200..299
            } catch (_: Exception) {
                false
            }
        }
        return false
    }

    private fun handleClientSocket(socket: Socket) {
        try {
            socket.tcpNoDelay = true
            val input = BufferedInputStream(socket.getInputStream(), 65536)
            val output = socket.getOutputStream()

            val headerBytes = readHeaderBytes(input)
            if (headerBytes.isEmpty()) {
                socket.close()
                return
            }

            val headerText = String(headerBytes, Charsets.ISO_8859_1)
            val lines = headerText.split("\r\n")
            if (lines.isEmpty()) {
                socket.close()
                return
            }
            val reqParts = lines[0].split(" ")
            if (reqParts.size < 2) {
                socket.close()
                return
            }

            val method = reqParts[0].uppercase()
            val fullTarget = reqParts[1]
            val qIdx = fullTarget.indexOf('?')
            val path = if (qIdx >= 0) fullTarget.substring(0, qIdx) else fullTarget
            val query = if (qIdx >= 0) fullTarget.substring(qIdx + 1) else ""

            val headers = HashMap<String, String>()
            for (i in 1 until lines.size) {
                val colon = lines[i].indexOf(':')
                if (colon > 0) {
                    val key = lines[i].substring(0, colon).trim().lowercase()
                    val valStr = lines[i].substring(colon + 1).trim()
                    headers[key] = valStr
                }
            }

            if (method == "OPTIONS") {
                sendSimpleResponse(output, 204, "No Content", "text/plain", ByteArray(0))
                socket.close()
                return
            }

            if (path == "/ws" && headers["upgrade"]?.equals("websocket", ignoreCase = true) == true) {
                handleWebSocket(socket, input, output, headers)
                return
            }

            val contentLength = headers["content-length"]?.toLongOrNull() ?: 0L

            when {
                method == "GET" && path == "/api/network-info" -> {
                    val ipsArr = JSONArray()
                    getLanInterfaceInfos().forEach { ipsArr.put(it.address) }
                    val json = JSONObject().apply {
                        put("lanIps", ipsArr)
                        put("port", localPort)
                        put("hostname", Build.MODEL ?: "Android")
                        put("udpDiscoveryActive", udpDiscoveryActive)
                        put("udpPort", UDP_PORT)
                    }
                    sendJsonResponse(output, 200, json)
                }

                method == "POST" && path == "/api/lan-signal" -> {
                    val bodyBytes = readFixedBytes(input, contentLength.toInt().coerceAtLeast(0))
                    val msg = JSONObject(String(bodyBytes, Charsets.UTF_8))
                    val targetId = msg.optString("targetId")
                    val target = wsPeers[targetId]
                    if (target?.wsClient != null) {
                        target.wsClient.sendText(msg.toString())
                        sendJsonResponse(output, 200, JSONObject().put("ok", true))
                    } else {
                        sendJsonResponse(output, 404, JSONObject().put("error", "Local peer not found"))
                    }
                }

                method == "POST" && path == "/api/transfers/init" -> {
                    val bodyBytes = readFixedBytes(input, contentLength.toInt().coerceAtLeast(0))
                    val reqJson = JSONObject(String(bodyBytes, Charsets.UTF_8))
                    val transferId = reqJson.optString("transferId").replace(Regex("[^a-zA-Z0-9_-]"), "")
                    val senderId = reqJson.optString("senderId")
                    val targetId = reqJson.optString("targetId")
                    val filesArr = reqJson.optJSONArray("files")

                    if (transferId.isBlank() || filesArr == null || filesArr.length() == 0) {
                        sendJsonResponse(output, 400, JSONObject().put("error", "Invalid transfer init"))
                    } else {
                        val dir = File(transferRoot, transferId).apply { mkdirs() }
                        val fileMap = ConcurrentHashMap<String, TransferFileRecord>()
                        for (i in 0 until filesArr.length()) {
                            val f = filesArr.getJSONObject(i)
                            val fid = f.optString("fileId").replace(Regex("[^a-zA-Z0-9_-]"), "")
                            val rawName = File(f.optString("name", "file.bin")).name
                            val safeName = rawName.replace(Regex("[<>:\"/\\\\|?*\\x00-\\x1F]"), "_").ifBlank { "file.bin" }
                            val diskFile = File(dir, "${fid}_${safeName}")
                            diskFile.writeBytes(ByteArray(0))
                            fileMap[fid] = TransferFileRecord(
                                fileId = fid,
                                name = safeName,
                                size = f.optLong("size", 0L),
                                mimeType = f.optString("mimeType", "application/octet-stream"),
                                diskFile = diskFile
                            )
                        }
                        transfers[transferId] = TransferSession(transferId, senderId, targetId, dir, fileMap)
                        sendJsonResponse(output, 200, JSONObject().put("ok", true).put("transferId", transferId))
                    }
                }

                method == "PUT" && path.startsWith("/api/transfers/") && path.endsWith("/chunk") -> {
                    val segs = path.trim('/').split('/')
                    if (segs.size == 6) {
                        val transferId = segs[2]
                        val fileId = segs[4]
                        val session = transfers[transferId]
                        val fileRec = session?.files?.get(fileId)
                        if (session == null || fileRec == null) {
                            skipBytes(input, contentLength)
                            sendJsonResponse(output, 404, JSONObject().put("error", "Transfer or file not found"))
                        } else {
                            val offset = headers["x-chunk-offset"]?.toLongOrNull() ?: 0L
                            var remaining = contentLength
                            RandomAccessFile(fileRec.diskFile, "rw").use { raf ->
                                raf.seek(offset)
                                val buf = ByteArray(16384)
                                while (remaining > 0) {
                                    val toRead = minOf(buf.size.toLong(), remaining).toInt()
                                    val read = input.read(buf, 0, toRead)
                                    if (read <= 0) break
                                    raf.write(buf, 0, read)
                                    remaining -= read
                                    fileRec.bytesWritten += read
                                }
                            }
                            sendJsonResponse(output, 200, JSONObject().put("ok", true).put("bytesWritten", fileRec.bytesWritten))
                        }
                    } else {
                        sendJsonResponse(output, 404, JSONObject().put("error", "Not found"))
                    }
                }

                method == "POST" && path.startsWith("/api/transfers/") && path.endsWith("/complete") -> {
                    val segs = path.trim('/').split('/')
                    if (segs.size == 4) {
                        val transferId = segs[2]
                        val session = transfers[transferId]
                        if (session == null) {
                            sendJsonResponse(output, 404, JSONObject().put("error", "Transfer not found"))
                        } else {
                            session.completed = true
                            session.files.values.forEach { it.completed = true }
                            if (session.targetId.isNotBlank()) {
                                val readyMsg = JSONObject().apply {
                                    put("type", "transfer:ready")
                                    put("transferId", transferId)
                                    put("senderId", session.senderId)
                                }
                                workerPool.execute { forwardToPeer(session.targetId, readyMsg) }
                            }
                            sendJsonResponse(output, 200, JSONObject().put("ok", true))
                        }
                    } else {
                        sendJsonResponse(output, 404, JSONObject().put("error", "Not found"))
                    }
                }

                method == "GET" && path.startsWith("/api/transfers/") && path.contains("/file/") -> {
                    val segs = path.trim('/').split('/')
                    if (segs.size == 5) {
                        val session = transfers[segs[2]]
                        val fileRec = session?.files?.get(segs[4])
                        if (fileRec == null || !fileRec.diskFile.exists()) {
                            sendJsonResponse(output, 404, JSONObject().put("error", "File not found"))
                        } else {
                            serveFileDownload(output, fileRec, headers["range"], query.contains("inline=1"))
                        }
                    } else {
                        sendJsonResponse(output, 404, JSONObject().put("error", "Not found"))
                    }
                }

                else -> serveAsset(output, path)
            }
            socket.close()
        } catch (_: Exception) {
            try {
                socket.close()
            } catch (_: Exception) {
            }
        }
    }

    private fun handleWebSocket(
        socket: Socket,
        input: BufferedInputStream,
        output: OutputStream,
        headers: Map<String, String>
    ) {
        val key = headers["sec-websocket-key"] ?: run {
            socket.close()
            return
        }
        val sha1 = MessageDigest.getInstance("SHA-1").digest((key + WS_GUID).toByteArray(Charsets.US_ASCII))
        val accept = Base64.encodeToString(sha1, Base64.NO_WRAP)

        val handshake = (
            "HTTP/1.1 101 Switching Protocols\r\n" +
                "Upgrade: websocket\r\n" +
                "Connection: Upgrade\r\n" +
                "Sec-WebSocket-Accept: $accept\r\n\r\n"
            ).toByteArray(Charsets.US_ASCII)
        output.write(handshake)
        output.flush()

        val wsClient = WsClient(socket, output)
        val dataIn = DataInputStream(input)

        try {
            while (running.get() && !socket.isClosed) {
                val b1 = dataIn.readUnsignedByte()
                val b2 = dataIn.readUnsignedByte()
                val opcode = b1 and 0x0F
                val masked = (b2 and 0x80) != 0
                var len = (b2 and 0x7F).toLong()
                if (len == 126L) {
                    len = dataIn.readUnsignedShort().toLong()
                } else if (len == 127L) {
                    len = dataIn.readLong()
                }

                val maskKey = if (masked) {
                    ByteArray(4).also { dataIn.readFully(it) }
                } else null

                val payload = ByteArray(len.toInt())
                dataIn.readFully(payload)
                if (maskKey != null) {
                    for (i in payload.indices) {
                        payload[i] = (payload[i].toInt() xor maskKey[i % 4].toInt()).toByte()
                    }
                }

                when (opcode) {
                    0x8 -> break // Close
                    0x9 -> wsClient.sendPong(payload) // Ping
                    0x1 -> {
                        val msg = JSONObject(String(payload, Charsets.UTF_8))
                        handleWsJson(wsClient, msg)
                    }
                }
            }
        } catch (_: Exception) {
        } finally {
            val pid = wsClient.peerId
            if (pid != null) {
                val existing = wsPeers[pid]
                if (existing?.wsClient === wsClient) {
                    wsPeers.remove(pid)
                    broadcastPeersForRoom(wsClient.roomId)
                }
            }
            try {
                socket.close()
            } catch (_: Exception) {
            }
        }
    }

    private fun handleWsJson(wsClient: WsClient, msg: JSONObject) {
        val type = msg.optString("type")
        when (type) {
            "peer:announce" -> {
                val p = msg.optJSONObject("peer") ?: return
                val id = p.optString("id")
                if (id.isBlank()) return
                val prevRoom = wsClient.roomId
                val roomId = p.optString("roomId", "local-wifi")
                wsClient.peerId = id
                wsClient.roomId = roomId

                val primaryIp = getPrimaryLanIp()
                val lanIps = if (primaryIp != "0.0.0.0") listOf(primaryIp) else emptyList()
                wsPeers[id] = PeerRecord(
                    id = id,
                    alias = p.optString("alias", "Android Device").take(40),
                    code = p.optString("code", "#00").take(8),
                    deviceType = p.optString("deviceType", "phone"),
                    os = p.optString("os", "Android"),
                    roomId = roomId,
                    lanIps = lanIps,
                    port = localPort,
                    directUrl = if (lanIps.isNotEmpty()) "http://${lanIps[0]}:$localPort" else null,
                    source = "ws",
                    lastSeen = System.currentTimeMillis(),
                    wsClient = wsClient
                )

                if (prevRoom != roomId) broadcastPeersForRoom(prevRoom)
                broadcastPeersForRoom(roomId)
                triggerDiscoveryNow()
            }

            "peer:scan" -> {
                triggerDiscoveryNow()
                val update = JSONObject().apply {
                    put("type", "peers:update")
                    put("peers", serializePeersForRoom(wsClient.roomId))
                }
                wsClient.sendText(update.toString())
            }

            "peer:heartbeat" -> {
                val pid = wsClient.peerId ?: return
                wsPeers[pid]?.lastSeen = System.currentTimeMillis()
            }

            "transfer:offer", "transfer:accept", "transfer:decline", "transfer:cancel",
            "transfer:progress", "transfer:ready", "rtc:offer", "rtc:answer", "rtc:ice" -> {
                val targetId = msg.optString("targetId")
                if (targetId.isBlank()) return
                val out = JSONObject(msg.toString())
                out.put("senderId", wsClient.peerId)
                workerPool.execute {
                    val delivered = forwardToPeer(targetId, out)
                    if (!delivered && type == "transfer:offer") {
                        val err = JSONObject().apply {
                            put("type", "transfer:error")
                            put("transferId", msg.optString("transferId"))
                            put("error", "Target device disconnected before receiving the request.")
                        }
                        wsClient.sendText(err.toString())
                    }
                }
            }
        }
    }

    private fun serveAsset(output: OutputStream, rawPath: String) {
        val clean = rawPath.trimStart('/').ifBlank { "index.html" }
        val stream: InputStream? = try {
            context.assets.open(clean)
        } catch (_: Exception) {
            try {
                context.assets.open("index.html")
            } catch (_: Exception) {
                null
            }
        }

        if (stream == null) {
            sendSimpleResponse(output, 404, "Not Found", "text/plain", "Not Found".toByteArray())
            return
        }

        val mime = when {
            clean.endsWith(".html") -> "text/html; charset=utf-8"
            clean.endsWith(".js") || clean.endsWith(".mjs") -> "application/javascript; charset=utf-8"
            clean.endsWith(".css") -> "text/css; charset=utf-8"
            clean.endsWith(".png") -> "image/png"
            clean.endsWith(".svg") -> "image/svg+xml"
            clean.endsWith(".json") -> "application/json; charset=utf-8"
            else -> URLConnection.guessContentTypeFromName(clean) ?: "application/octet-stream"
        }

        val bytes = stream.use { it.readBytes() }
        sendSimpleResponse(output, 200, "OK", mime, bytes)
    }

    private fun serveFileDownload(
        output: OutputStream,
        fileRec: TransferFileRecord,
        rangeHeader: String?,
        inline: Boolean
    ) {
        val total = fileRec.diskFile.length()
        val encodedName = URLEncoder.encode(fileRec.name, "UTF-8").replace("+", "%20")
        val disp = "${if (inline) "inline" else "attachment"}; filename=\"$encodedName\""

        var start = 0L
        var end = (total - 1).coerceAtLeast(0L)
        var isPartial = false

        if (!rangeHeader.isNullOrBlank() && rangeHeader.startsWith("bytes=")) {
            val parts = rangeHeader.removePrefix("bytes=").split("-")
            start = parts[0].toLongOrNull() ?: 0L
            end = parts.getOrNull(1)?.toLongOrNull() ?: (total - 1).coerceAtLeast(0L)
            isPartial = true
        }

        val len = if (total == 0L) 0L else (end - start + 1).coerceAtLeast(0L)
        val headers = StringBuilder()
        if (isPartial) {
            headers.append("HTTP/1.1 206 Partial Content\r\n")
            headers.append("Content-Range: bytes $start-$end/$total\r\n")
        } else {
            headers.append("HTTP/1.1 200 OK\r\n")
        }
        headers.append("Content-Type: ${fileRec.mimeType}\r\n")
        headers.append("Accept-Ranges: bytes\r\n")
        headers.append("Content-Disposition: $disp\r\n")
        headers.append("Content-Length: $len\r\n")
        headers.append("Access-Control-Allow-Origin: *\r\n")
        headers.append("Access-Control-Expose-Headers: Content-Length, Content-Range, Accept-Ranges\r\n")
        headers.append("Connection: close\r\n\r\n")
        output.write(headers.toString().toByteArray(Charsets.US_ASCII))

        if (len > 0) {
            FileInputStream(fileRec.diskFile).use { fis ->
                fis.skip(start)
                val buf = ByteArray(65536)
                var remaining = len
                while (remaining > 0) {
                    val read = fis.read(buf, 0, minOf(buf.size.toLong(), remaining).toInt())
                    if (read <= 0) break
                    output.write(buf, 0, read)
                    remaining -= read
                }
            }
        }
        output.flush()
    }

    private fun sendJsonResponse(output: OutputStream, status: Int, json: JSONObject) {
        val statusText = if (status == 200) "OK" else if (status == 400) "Bad Request" else "Not Found"
        sendSimpleResponse(
            output,
            status,
            statusText,
            "application/json; charset=utf-8",
            json.toString().toByteArray(Charsets.UTF_8)
        )
    }

    private fun sendSimpleResponse(
        output: OutputStream,
        status: Int,
        statusText: String,
        contentType: String,
        body: ByteArray
    ) {
        val headers = (
            "HTTP/1.1 $status $statusText\r\n" +
                "Content-Type: $contentType\r\n" +
                "Content-Length: ${body.size}\r\n" +
                "Access-Control-Allow-Origin: *\r\n" +
                "Access-Control-Allow-Methods: GET, POST, PUT, DELETE, OPTIONS\r\n" +
                "Access-Control-Allow-Headers: Content-Type, X-Chunk-Offset, X-Chunk-Index, Range\r\n" +
                "Access-Control-Expose-Headers: Content-Length, Content-Range, Accept-Ranges\r\n" +
                "Connection: close\r\n\r\n"
            ).toByteArray(Charsets.US_ASCII)
        output.write(headers)
        if (body.isNotEmpty()) output.write(body)
        output.flush()
    }

    private fun readHeaderBytes(input: BufferedInputStream): ByteArray {
        val baos = ByteArrayOutputStream()
        var prev3 = 0
        var prev2 = 0
        var prev1 = 0
        while (baos.size() < 65536) {
            val b = input.read()
            if (b == -1) break
            baos.write(b)
            if (prev3 == '\r'.code && prev2 == '\n'.code && prev1 == '\r'.code && b == '\n'.code) {
                break
            }
            prev3 = prev2
            prev2 = prev1
            prev1 = b
        }
        return baos.toByteArray()
    }

    private fun readFixedBytes(input: BufferedInputStream, length: Int): ByteArray {
        val buf = ByteArray(length)
        var offset = 0
        while (offset < length) {
            val read = input.read(buf, offset, length - offset)
            if (read <= 0) break
            offset += read
        }
        return if (offset == length) buf else buf.copyOf(offset)
    }

    private fun skipBytes(input: BufferedInputStream, length: Long) {
        var remaining = length
        val buf = ByteArray(8192)
        while (remaining > 0) {
            val read = input.read(buf, 0, minOf(buf.size.toLong(), remaining).toInt())
            if (read <= 0) break
            remaining -= read
        }
    }
}

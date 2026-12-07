package com.nimbalyst.app.sync

import com.google.gson.Gson
import com.nimbalyst.app.pairing.PairingCredentials
import java.net.InetAddress
import java.net.ServerSocket
import kotlin.concurrent.thread
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Test

class HttpTokenRefresherTest {
    private fun refreshAnswered(status: Int): TokenRefresh =
        ServerSocket(0, 1, InetAddress.getLoopbackAddress()).use { server ->
            thread {
                server.accept().use { socket ->
                    val input = socket.getInputStream().bufferedReader()
                    val contentLength = generateSequence { input.readLine() }
                        .takeWhile { it.isNotEmpty() }
                        .firstOrNull { it.startsWith("Content-Length:", ignoreCase = true) }
                        ?.substringAfter(':')?.trim()?.toInt() ?: 0
                    repeat(contentLength) { input.read() }
                    socket.getOutputStream().write(
                        "HTTP/1.1 $status X\r\nContent-Length: 0\r\nConnection: close\r\n\r\n".toByteArray()
                    )
                }
            }
            val credentials = PairingCredentials(
                serverUrl = "ws://127.0.0.1:${server.localPort}",
                encryptionSeed = "seed",
                sessionToken = "session-token",
            )
            runBlocking { HttpTokenRefresher(Gson()).refresh(credentials) }
        }

    @Test
    fun `a revoked, unknown or expired session asks to sign in again at once, as on iOS`() {
        assertEquals(TokenRefresh.Expired, refreshAnswered(404))
        assertEquals(TokenRefresh.Expired, refreshAnswered(401))
        assertEquals(TokenRefresh.Rejected, refreshAnswered(403))
        assertEquals(TokenRefresh.Unavailable, refreshAnswered(500))
    }
}

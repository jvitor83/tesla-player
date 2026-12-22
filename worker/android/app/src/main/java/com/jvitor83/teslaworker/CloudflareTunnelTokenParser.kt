package com.jvitor83.teslaworker

import org.json.JSONObject
import java.util.Base64

data class ParsedTunnelToken(
    val rawToken: String,
    val accountId: String,
    val tunnelId: String,
    val secret: String,
) {
    fun shortTunnelId(): String =
        if (tunnelId.length > 12) "${tunnelId.take(8)}…" else tunnelId
}

/**
 * Universal parser for Cloudflare Zero Trust Tunnel tokens.
 *
 * Accepts raw Base64 tokens OR full install commands copied from the Cloudflare dashboard:
 *  - `cloudflared.exe service install eyJhIjoi...`
 *  - `sudo cloudflared service install eyJhIjoi...`
 *  - `docker run cloudflare/cloudflared:latest tunnel --no-autoupdate run --token eyJhIjoi...`
 *  - quoted / multi-line pastes
 */
object CloudflareTunnelTokenParser {

    private val UUID_REGEX =
        Regex("^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$")

    // Base64-encoded JSON starts with `{` -> `ey` in Base64.
    private val TOKEN_CANDIDATE_REGEX = Regex("[A-Za-z0-9+/_=-]{40,}")

    /**
     * Extracts and validates the tunnel token from arbitrary user input.
     * Throws [IllegalArgumentException] with a clear user-facing reason if invalid.
     */
    fun parse(rawInput: String): ParsedTunnelToken {
        val trimmed = rawInput.trim()
        require(trimmed.isNotEmpty()) { "Paste your Cloudflare Tunnel token first." }

        val candidates = extractCandidates(trimmed)
        var lastReason: String? = null
        for (candidate in candidates) {
            val decoded = decodeTokenJson(candidate)
            if (decoded != null) {
                val accountId = decoded.optString("a", "").trim()
                val tunnelId = decoded.optString("t", "").trim()
                val secret = decoded.optString("s", "").trim()
                if (accountId.isEmpty() || tunnelId.isEmpty() || secret.isEmpty()) {
                    lastReason = "Token JSON is missing required Cloudflare fields (a, t, s)."
                    continue
                }
                if (!UUID_REGEX.matches(tunnelId)) {
                    lastReason = "Tunnel ID inside token does not look like a valid UUID."
                    continue
                }
                return ParsedTunnelToken(
                    rawToken = candidate,
                    accountId = accountId,
                    tunnelId = tunnelId,
                    secret = secret,
                )
            }
        }
        throw IllegalArgumentException(
            lastReason ?: "Invalid Cloudflare Tunnel token. Copy the full install command or eyJ... token from Cloudflare Zero Trust.",
        )
    }

    fun tryParse(rawInput: String): ParsedTunnelToken? =
        runCatching { parse(rawInput) }.getOrNull()

    /** Normalizes a Cloudflare Public Hostname (e.g. `https://tesla.example.com/` -> `tesla.example.com`). */
    fun normalizeTunnelHostname(raw: String): String {
        val cleaned = raw.trim().lowercase()
            .removePrefix("https://")
            .removePrefix("http://")
            .substringBefore("/")
            .substringBefore("?")
            .substringBefore("#")
            .substringBefore(":")
            .trimEnd('.')
        if (cleaned.isEmpty() || !cleaned.contains(".") || cleaned.contains(" ")) {
            return ""
        }
        return cleaned
    }

    private fun extractCandidates(input: String): List<String> {
        val out = LinkedHashSet<String>()

        // 1. Check explicit `--token <val>` or `service install <val>` patterns first.
        val tokenFlagMatch = Regex("(?:--token(?:=|\\s+)|service\\s+install\\s+)[\"']?([^\\s\"']+)[\"']?")
            .find(input)
        if (tokenFlagMatch != null) {
            cleanToken(tokenFlagMatch.groupValues[1])?.let { out.add(it) }
        }

        // 2. If user pasted a raw token split across newlines/spaces, test the stripped whole string.
        val collapsed = input.replace(Regex("[\\s\"'`]+"), "")
        if (collapsed.startsWith("ey")) {
            cleanToken(collapsed)?.let { out.add(it) }
        }

        // 3. Scan any Base64-like tokens in the pasted command (preferring those starting with `ey`).
        val matches = TOKEN_CANDIDATE_REGEX.findAll(input).map { it.value }.toList()
        matches.filter { it.startsWith("ey") }.forEach { cleanToken(it)?.let { c -> out.add(c) } }
        matches.filterNot { it.startsWith("ey") }.forEach { cleanToken(it)?.let { c -> out.add(c) } }

        return out.toList()
    }

    private fun cleanToken(raw: String): String? {
        val stripped = raw.trim().trim('"', '\'', '`', ';', ',')
        return if (stripped.length >= 40) stripped else null
    }

    private fun decodeTokenJson(candidate: String): JSONObject? {
        val normalized = candidate.replace('-', '+').replace('_', '/')
        val padLen = (4 - (normalized.length % 4)) % 4
        val padded = normalized + "=".repeat(padLen)
        return runCatching {
            val bytes = Base64.getDecoder().decode(padded)
            val text = String(bytes, Charsets.UTF_8).trim()
            if (!text.startsWith("{") || !text.endsWith("}")) return null
            JSONObject(text)
        }.getOrNull()
    }
}

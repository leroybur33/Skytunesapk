package app.skytunes.nativeapp.data.crypto

import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import java.security.KeyStore
import java.security.SecureRandom
import java.util.Base64
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec
import javax.crypto.spec.SecretKeySpec

/**
 * Hardware-backed AES-256-GCM encryption for on-device Drive tokens & converter server auth tokens.
 * Uses AndroidKeyStore when available on Android, with deterministic test key support on JVM unit tests.
 */
object SecureVault {
    private const val KEYSTORE_ALIAS = "skytunes_native_vault_aes256"
    private const val TRANSFORMATION = "AES/GCM/NoPadding"
    private const val IV_LEN = 12
    private const val TAG_BITS = 128

    private fun getOrCreateKey(testKeyBytes: ByteArray? = null): SecretKey {
        if (testKeyBytes != null) {
            return SecretKeySpec(testKeyBytes.copyOf(32), "AES")
        }
        val ks = KeyStore.getInstance("AndroidKeyStore")
        ks.load(null)
        val existing = ks.getKey(KEYSTORE_ALIAS, null) as? SecretKey
        if (existing != null) return existing

        val gen = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore")
        val spec = KeyGenParameterSpec.Builder(
            KEYSTORE_ALIAS,
            KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT
        )
            .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
            .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
            .setKeySize(256)
            .build()
        gen.init(spec)
        return gen.generateKey()
    }

    fun encrypt(plaintext: String, testKeyBytes: ByteArray? = null): String {
        if (plaintext.isBlank()) return ""
        val key = getOrCreateKey(testKeyBytes)
        val cipher = Cipher.getInstance(TRANSFORMATION)
        if (testKeyBytes != null) {
            val iv = ByteArray(IV_LEN).also { SecureRandom().nextBytes(it) }
            cipher.init(Cipher.ENCRYPT_MODE, key, GCMParameterSpec(TAG_BITS, iv))
            val ct = cipher.doFinal(plaintext.toByteArray(Charsets.UTF_8))
            return Base64.getEncoder().encodeToString(iv + ct)
        } else {
            cipher.init(Cipher.ENCRYPT_MODE, key)
            val iv = cipher.iv
            val ct = cipher.doFinal(plaintext.toByteArray(Charsets.UTF_8))
            return Base64.getEncoder().encodeToString(iv + ct)
        }
    }

    fun decrypt(encoded: String, testKeyBytes: ByteArray? = null): String {
        if (encoded.isBlank()) return ""
        return try {
            val raw = Base64.getDecoder().decode(encoded)
            if (raw.size <= IV_LEN) return ""
            val iv = raw.copyOfRange(0, IV_LEN)
            val ct = raw.copyOfRange(IV_LEN, raw.size)
            val key = getOrCreateKey(testKeyBytes)
            val cipher = Cipher.getInstance(TRANSFORMATION)
            cipher.init(Cipher.DECRYPT_MODE, key, GCMParameterSpec(TAG_BITS, iv))
            String(cipher.doFinal(ct), Charsets.UTF_8)
        } catch (_: Throwable) {
            ""
        }
    }

    fun maskToken(token: String): String {
        if (token.isBlank()) return ""
        if (token.length <= 6) return "••••••"
        return "${token.take(3)}••••••${token.takeLast(3)}"
    }
}

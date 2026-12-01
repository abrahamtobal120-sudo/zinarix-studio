package com.zinarix.remote;

import android.annotation.SuppressLint;

import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.security.cert.CertificateEncodingException;
import java.security.cert.CertificateException;
import java.security.cert.X509Certificate;
import java.util.Locale;
import java.util.regex.Pattern;

import javax.net.ssl.X509TrustManager;

/**
 * D1: the certificate of the computer, pinned at pairing.
 *
 * On the same Wi-Fi the computer serves HTTPS with its own certificate (nobody signs it). The
 * pairing link carries its SHA-256 (https://192.168.x.x:47390/#fp=&lt;64 hex&gt;) and the app
 * accepts that certificate and no other: not the phone's authorities, not a different one on
 * the same address. Plain Java (no Android classes) so the check runs in JVM unit tests.
 */
final class Pin {
    private static final Pattern FP = Pattern.compile("[0-9a-f]{64}");

    private Pin() {}

    /** A fingerprint as the link carries it (64 lowercase hex), or null. */
    static String clean(String fp) {
        if (fp == null) return null;
        String f = fp.trim().toLowerCase(Locale.ROOT).replace(":", "");
        return FP.matcher(f).matches() ? f : null;
    }

    /** SHA-256 of the DER of a certificate, 64 lowercase hex. */
    static String sha256(byte[] der) {
        try {
            byte[] h = MessageDigest.getInstance("SHA-256").digest(der);
            StringBuilder sb = new StringBuilder(64);
            for (byte b : h) sb.append(String.format(Locale.ROOT, "%02x", b & 0xff));
            return sb.toString();
        } catch (NoSuchAlgorithmException e) {
            throw new IllegalStateException(e);
        }
    }

    /** Is this the pinned certificate? (constant time; false for anything missing) */
    static boolean matches(X509Certificate cert, String pinned) {
        String want = clean(pinned);
        if (cert == null || want == null) return false;
        try {
            return MessageDigest.isEqual(sha256(cert.getEncoded()).getBytes(), want.getBytes());
        } catch (CertificateEncodingException e) {
            return false;
        }
    }

    /**
     * For native HTTPS calls to the computer (HttpsURLConnection / SSLContext): trusts the
     * pinned certificate only. The panel itself is a WebView, pinned in
     * MainActivity.onReceivedSslError with {@link #matches}.
     */
    @SuppressLint("CustomX509TrustManager") // trusts exactly one certificate, by its SHA-256
    static X509TrustManager trustManager(String pinned) {
        final String want = clean(pinned);
        return new X509TrustManager() {
            @Override
            public void checkClientTrusted(X509Certificate[] chain, String authType) throws CertificateException {
                throw new CertificateException("no client certificates");
            }

            @Override
            public void checkServerTrusted(X509Certificate[] chain, String authType) throws CertificateException {
                if (want == null || chain == null || chain.length == 0 || !matches(chain[0], want))
                    throw new CertificateException("The computer's certificate is not the one paired");
            }

            @Override
            public X509Certificate[] getAcceptedIssuers() {
                return new X509Certificate[0];
            }
        };
    }
}

package com.zinarix.remote;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;
import static org.junit.Assert.fail;

import java.io.ByteArrayInputStream;
import java.nio.charset.StandardCharsets;
import java.security.cert.CertificateException;
import java.security.cert.CertificateFactory;
import java.security.cert.X509Certificate;

import javax.net.ssl.X509TrustManager;

import org.junit.Test;

/**
 * D1: the pinned certificate. Two certificates made by the desktop's phoneCert.ts (the same
 * code that makes the computer's), with the fingerprints the pairing link would carry.
 */
public class PinTest {
    private static final String A_FP = "06178501971ff246fc95d7225a1703c9785c60e5200ed2447cd30a58fca93548";
    private static final String A = "-----BEGIN CERTIFICATE-----\n"
            + "MIIBgTCCASegAwIBAgIQZyKpNBw/GLQ082d7nZapOTAKBggqhkjOPQQDAjAZMRcw\n"
            + "FQYDVQQDDA5aaW5hcml4IFN0dWRpbzAeFw0yNjExMjkwMDAwMDBaFw0zNjExMjkw\n"
            + "MDAwMDBaMBkxFzAVBgNVBAMMDlppbmFyaXggU3R1ZGlvMFkwEwYHKoZIzj0CAQYI\n"
            + "KoZIzj0DAQcDQgAEYQxd+aNW9sIVVkXJq5x8ehT6DUJAndqr8RRLEkTOAp2UAEJA\n"
            + "VhLNkzg+htaVz56Jlbkdi+aazNLte06GmQgBo6NRME8wDAYDVR0TAQH/BAIwADAO\n"
            + "BgNVHQ8BAf8EBAMCB4AwEwYDVR0lBAwwCgYIKwYBBQUHAwEwGgYDVR0RBBMwEYIJ\n"
            + "bG9jYWxob3N0hwR/AAABMAoGCCqGSM49BAMCA0gAMEUCIEVx/Hl6S86GAZrP+My2\n"
            + "JHDLU6MhdA8BeicMA2YRjKWuAiEAvXhQu7Ol2BLMnNVg+bGWX0rGtTNj2BGJeZ2B\n"
            + "pK7RT9o=\n"
            + "-----END CERTIFICATE-----\n";
    private static final String B_FP = "f6b56830a21a212d8552d35c241b73124230824198a03e7abaee31c45381554e";
    private static final String B = "-----BEGIN CERTIFICATE-----\n"
            + "MIIBgTCCASegAwIBAgIQYwfm2qG02GmiW+PC9phvTzAKBggqhkjOPQQDAjAZMRcw\n"
            + "FQYDVQQDDA5aaW5hcml4IFN0dWRpbzAeFw0yNjExMjkwMDAwMDBaFw0zNjExMjkw\n"
            + "MDAwMDBaMBkxFzAVBgNVBAMMDlppbmFyaXggU3R1ZGlvMFkwEwYHKoZIzj0CAQYI\n"
            + "KoZIzj0DAQcDQgAE9V6tQz4KJpBvFMJBbbNZMQGFxJIZJ+vvxWjECaVkSNbiqadY\n"
            + "AHskg4lu23yJ5VDocO8XdhUuehpgs0W85NtiMaNRME8wDAYDVR0TAQH/BAIwADAO\n"
            + "BgNVHQ8BAf8EBAMCB4AwEwYDVR0lBAwwCgYIKwYBBQUHAwEwGgYDVR0RBBMwEYIJ\n"
            + "bG9jYWxob3N0hwR/AAABMAoGCCqGSM49BAMCA0gAMEUCIB1HxdPRCiOXcVCmcQFG\n"
            + "VxGVgv3R3L+daiLHwbUxoxtoAiEAjbJ8QSHylaWgKzoEEJWx2bsR25p0T1ILXBqY\n"
            + "3eRArnI=\n"
            + "-----END CERTIFICATE-----\n";

    private static X509Certificate cert(String pem) throws CertificateException {
        return (X509Certificate) CertificateFactory.getInstance("X.509")
                .generateCertificate(new ByteArrayInputStream(pem.getBytes(StandardCharsets.US_ASCII)));
    }

    @Test
    public void fingerprintIsTheSha256OfTheDer() throws Exception {
        assertEquals(A_FP, Pin.sha256(cert(A).getEncoded()));
        assertEquals(B_FP, Pin.sha256(cert(B).getEncoded()));
    }

    @Test
    public void acceptsOnlyThePinnedCertificate() throws Exception {
        assertTrue(Pin.matches(cert(A), A_FP));
        // As some tools print it (upper case with colons).
        assertTrue(Pin.matches(cert(A), A_FP.toUpperCase().replaceAll("(..)(?!$)", "$1:")));
        assertFalse(Pin.matches(cert(B), A_FP));
        assertFalse(Pin.matches(cert(A), B_FP));
        assertFalse(Pin.matches(null, A_FP));
        assertFalse(Pin.matches(cert(A), null));
        assertFalse(Pin.matches(cert(A), "06178501"));
    }

    @Test
    public void cleansFingerprints() {
        assertEquals(A_FP, Pin.clean(" " + A_FP.toUpperCase() + " "));
        assertNull(Pin.clean(A_FP + "00"));
        assertNull(Pin.clean("zz" + A_FP.substring(2)));
        assertNull(Pin.clean(null));
    }

    @Test
    public void trustManagerRefusesAnyOtherCertificate() throws Exception {
        X509TrustManager tm = Pin.trustManager(A_FP);
        tm.checkServerTrusted(new X509Certificate[] {cert(A)}, "ECDHE_ECDSA");
        try {
            tm.checkServerTrusted(new X509Certificate[] {cert(B)}, "ECDHE_ECDSA");
            fail("a different certificate was trusted");
        } catch (CertificateException expected) {
            // Refused.
        }
        try {
            tm.checkServerTrusted(new X509Certificate[0], "ECDHE_ECDSA");
            fail("an empty chain was trusted");
        } catch (CertificateException expected) {
            // Refused.
        }
        try {
            Pin.trustManager(null).checkServerTrusted(new X509Certificate[] {cert(A)}, "ECDHE_ECDSA");
            fail("no pin trusted something");
        } catch (CertificateException expected) {
            // Refused.
        }
        assertEquals(0, tm.getAcceptedIssuers().length);
    }
}

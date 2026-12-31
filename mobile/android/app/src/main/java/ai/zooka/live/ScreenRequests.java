package ai.zooka.live;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.Arrays;
import java.util.UUID;

/** Main-thread request ownership, independent of the Android permission launcher. */
final class ScreenRequests {
    enum Start { NEW, PENDING, ACTIVE, CONFLICT, STALE }

    private String document = UUID.randomUUID().toString();
    private long last;
    private String current;
    private byte[] target;
    private boolean active;

    String document() { return document; }
    String current() { return current; }

    void replaceDocument() {
        end();
        document = UUID.randomUUID().toString();
        last = 0;
    }

    void end() {
        current = null;
        target = null;
        active = false;
    }

    void started() { active = true; }

    private long sequenceOf(String id) {
        if (!id.startsWith(document + ":")) return 0;
        try {
            return Long.parseLong(id.substring(document.length() + 1));
        } catch (NumberFormatException invalid) {
            return 0;
        }
    }

    boolean shouldStop(String id) {
        // Retire a cancellation even if its start is still queued.
        last = Math.max(last, sequenceOf(id));
        return id.equals(current);
    }

    Start begin(String id, String url, String token) {
        long sequence = sequenceOf(id);
        if (id.equals(current)) {
            if (!Arrays.equals(target, fingerprint(url, token))) return Start.CONFLICT;
            return active ? Start.ACTIVE : Start.PENDING;
        }
        // A replay after stop/denial must never open another permission prompt.
        if (sequence <= last) return Start.STALE;
        last = sequence;
        if (current != null) return Start.CONFLICT;
        current = id;
        target = fingerprint(url, token);
        return Start.NEW;
    }

    // A LiveKit endpoint can serve many rooms. Match the exact single-room grant
    // without keeping the credential after connect or echoing it to the page.
    private static byte[] fingerprint(String url, String token) {
        try {
            MessageDigest hash = MessageDigest.getInstance("SHA-256");
            hash.update(url.getBytes(StandardCharsets.UTF_8));
            hash.update((byte) 0);
            return hash.digest(token.getBytes(StandardCharsets.UTF_8));
        } catch (NoSuchAlgorithmException impossible) {
            throw new AssertionError(impossible);
        }
    }
}

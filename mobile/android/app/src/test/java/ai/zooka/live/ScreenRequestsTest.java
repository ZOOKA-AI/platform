package ai.zooka.live;

import static ai.zooka.live.ScreenRequests.Start.*;

/** Standalone JDK test. Uses no Android classes, network or real credentials. */
public final class ScreenRequestsTest {
    private static final String URL = "wss://rooms.example.test";

    private static void check(boolean condition) {
        if (!condition) throw new AssertionError();
    }

    public static void main(String[] args) {
        ScreenRequests requests = new ScreenRequests();
        String doc = requests.document();
        String first = doc + ":1";
        check(requests.begin("", URL, "one") == STALE);
        check(requests.begin(first, URL, "one") == NEW);
        check(requests.begin(first, URL, "one") == PENDING);
        check(requests.begin(first, URL, "other") == CONFLICT);
        check(requests.begin(doc + ":2", URL, "other") == CONFLICT);
        check(first.equals(requests.current()));
        requests.started();
        check(requests.begin(first, URL, "one") == ACTIVE);
        check(requests.begin(first, URL, "other") == CONFLICT);
        check(requests.begin(first, URL + "/other", "one") == CONFLICT);
        check(requests.begin(doc + ":3", URL, "other") == CONFLICT);
        requests.end();
        check(requests.current() == null);
        check(requests.begin(first, URL, "one") == STALE);
        check(requests.begin(doc + ":3", URL, "other") == STALE);
        check(requests.begin(doc + ":4", URL, "other") == NEW);
        requests.replaceDocument();
        check(requests.current() == null);
        check(requests.begin(doc + ":5", URL, "one") == STALE);
        String fresh = requests.document() + ":1";
        check(requests.begin(fresh, URL, "one") == NEW);
        requests.started();
        check(requests.begin(first, URL, "one") == STALE);
        check(fresh.equals(requests.current()));
        check(!requests.shouldStop(first));
        check(requests.shouldStop(fresh));
        requests.replaceDocument();
        check(requests.current() == null);
        check(requests.begin(fresh, URL, "one") == STALE);
        String delayed = requests.document() + ":1";
        check(!requests.shouldStop(delayed));
        check(requests.begin(delayed, URL, "late") == STALE);
        check(requests.begin(requests.document() + ":2", URL, "new") == NEW);
        check(!requests.shouldStop(delayed));
        System.out.println("ScreenRequestsTest passed");
    }
}

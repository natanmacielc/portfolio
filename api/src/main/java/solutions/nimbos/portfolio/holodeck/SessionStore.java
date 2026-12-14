package solutions.nimbos.portfolio.holodeck;

import java.util.List;
import java.util.Optional;

/**
 * Where sessions live between requests. Every write is conditional (create only if absent, replace only the version
 * that was read), so two requests on one session can't both spend: the second write fails and that request stops.
 * The same store counts the day's sessions across every API instance, which the per-instance limits can't do.
 */
public interface SessionStore {

    /** A session and the version it was read at. */
    record Versioned(HolodeckSession session, String version) {}

    Optional<Versioned> load(String day, String id);

    /** Writes a new session; false if one with this id exists. */
    boolean create(HolodeckSession session);

    /** Replaces the session if it is still at {@code version}: the new version, or null if someone else wrote it first. */
    String replace(HolodeckSession session, String version);

    /**
     * Claims one of the day's {@code cap} session slots for {@code sessionId}, across every instance.
     *
     * @return false when all of them are taken
     */
    boolean claimSlot(String day, String sessionId, int cap);

    /** Counts a session start refused by the daily cap (approximate: the S3 store batches them). */
    void capHit(String day);

    /** Cap hits per day, for {@code days}. */
    java.util.Map<String, Integer> capHits(List<String> days);

    /** Sessions created on {@code days} (newest first), for the control room. */
    List<HolodeckSession> recent(List<String> days);
}

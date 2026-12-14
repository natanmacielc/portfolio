package solutions.nimbos.portfolio.holodeck;

import java.util.Comparator;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.concurrent.atomic.AtomicLong;

/** {@link SessionStore} in memory, for local runs and tests: one instance, so its counts are exact. */
public final class MemorySessionStore implements SessionStore {

    private final Map<String, Versioned> sessions = new ConcurrentHashMap<>();
    private final Map<String, Set<String>> slots = new ConcurrentHashMap<>();
    private final Map<String, AtomicInteger> capHits = new ConcurrentHashMap<>();
    private final AtomicLong versions = new AtomicLong();

    private static String key(String day, String id) { return day + "/" + id; }

    @Override
    public Optional<Versioned> load(String day, String id) {
        return Optional.ofNullable(sessions.get(key(day, id)));
    }

    @Override
    public boolean create(HolodeckSession session) {
        return sessions.putIfAbsent(key(session.day(), session.id()), next(session)) == null;
    }

    @Override
    public String replace(HolodeckSession session, String version) {
        String k = key(session.day(), session.id());
        Versioned now = sessions.get(k);
        Versioned next = next(session);
        return now != null && now.version().equals(version) && sessions.replace(k, now, next) ? next.version() : null;
    }

    private Versioned next(HolodeckSession s) { return new Versioned(s, Long.toString(versions.incrementAndGet())); }

    @Override
    public synchronized boolean claimSlot(String day, String sessionId, int cap) {
        Set<String> taken = slots.computeIfAbsent(day, d -> ConcurrentHashMap.newKeySet());
        return taken.size() < cap && taken.add(sessionId);
    }

    @Override
    public void capHit(String day) { capHits.computeIfAbsent(day, d -> new AtomicInteger()).incrementAndGet(); }

    @Override
    public Map<String, Integer> capHits(List<String> days) {
        Map<String, Integer> out = new java.util.LinkedHashMap<>();
        days.forEach(d -> { AtomicInteger n = capHits.get(d); out.put(d, n == null ? 0 : n.get()); });
        return out;
    }

    @Override
    public List<HolodeckSession> recent(List<String> days) {
        return sessions.values().stream().map(Versioned::session).filter(s -> days.contains(s.day()))
                .sorted(Comparator.comparingLong(HolodeckSession::createdAt).reversed()).toList();
    }
}

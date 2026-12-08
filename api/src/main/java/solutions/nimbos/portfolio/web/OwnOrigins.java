package solutions.nimbos.portfolio.web;

import java.util.ArrayList;
import java.util.List;
import java.util.regex.Pattern;
import solutions.nimbos.portfolio.AppProperties;

/**
 * The browser origins allowed to call endpoints that send email or spend money: the site itself, plus local dev
 * servers only when the API runs locally (no {@code app.secret}, which production always has; see ProductionChecks).
 */
public final class OwnOrigins {

    private static final Pattern LOCAL = Pattern.compile("http://(localhost|127\\.0\\.0\\.1)(:\\d+)?");

    private OwnOrigins() {}

    static boolean local(AppProperties props) { return props.secret() == null || props.secret().isBlank(); }

    /** CORS origin patterns, for {@link WebConfig}. */
    static String[] patterns(AppProperties props) {
        List<String> own = new ArrayList<>(List.of(props.siteUrl()));
        if (local(props)) own.addAll(List.of("http://localhost:[*]", "http://127.0.0.1:[*]"));
        return own.toArray(String[]::new);
    }

    /** True when a request carries no Origin (a server-side or native client) or one of ours. */
    static boolean allowed(String origin, AppProperties props) {
        if (origin == null || origin.isBlank()) return true;
        return origin.equals(props.siteUrl()) || (local(props) && LOCAL.matcher(origin).matches());
    }
}

package solutions.nimbos.portfolio.ask;

import java.util.List;
import java.util.regex.Pattern;

/** Exposes AskService's package-private grounding patterns to tests in other packages. */
public final class AskServiceAccess {
    private AskServiceAccess() {}
    /** The e-mail and phone shapes the grounding check refuses (the same as scripts/pii-guard.mjs). */
    public static List<Pattern> pii() { return AskService.PII; }
}

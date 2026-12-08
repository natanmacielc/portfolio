package solutions.nimbos.portfolio.hire;

/** Exposes HireService's package-private helpers to tests in other packages. */
public final class HireServiceAccess {
    private HireServiceAccess() {}
    public static String oneLine(String s) { return HireService.oneLine(s); }
}

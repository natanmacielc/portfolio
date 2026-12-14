package solutions.nimbos.portfolio;

import java.util.List;
import java.util.regex.Pattern;

/**
 * E-mail and phone shapes, the same as scripts/pii-guard.mjs. The site publishes neither, so one in an Ask Natan
 * answer is a leak, and one in a Holodeck request keeps that request off the public control room.
 */
public final class PersonalData {

    public static final List<Pattern> PATTERNS = List.of(
            Pattern.compile("[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\\.[A-Za-z0-9-]+)*\\.[A-Za-z]{2,}"),
            Pattern.compile("\\+\\s?55[\\s().-]*\\d{2}[\\s().-]*9?\\d{4}[\\s.-]?\\d{4}"),
            Pattern.compile("\\(\\d{2}\\)\\s?9?\\d{4}[-\\s.]?\\d{4}\\b"),
            Pattern.compile("\\b[1-9]{2}\\s9\\d{4}[-\\s.]\\d{4}\\b"),
            Pattern.compile("\\b(?:55)?[1-9]{2}9\\d{8}\\b"),
            Pattern.compile("\\+\\d{1,3}[\\s.-]?\\(?\\d{1,4}\\)?[\\s.-]?\\d{3,5}[\\s.-]?\\d{3,5}"));

    private PersonalData() {}

    public static boolean found(String text) {
        return text != null && PATTERNS.stream().anyMatch(p -> p.matcher(text).find());
    }
}

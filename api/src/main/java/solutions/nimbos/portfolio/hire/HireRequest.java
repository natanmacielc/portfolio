package solutions.nimbos.portfolio.hire;

import io.swagger.v3.oas.annotations.media.Schema;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Size;
import java.util.List;

@Schema(description = "A project or role brief. Sent to Natan's inbox; nothing else is done with it.")
public record HireRequest(
        @NotBlank @Size(max = 120) @Schema(example = "Ada Lovelace") String name,
        @NotBlank @Size(max = 200) @Schema(description = "Email, LinkedIn URL, or other way to reply", example = "ada@example.com") String contact,
        @Size(max = 120) String company,
        @NotBlank @Size(min = 10, max = 4000) @Schema(example = "We need to migrate a settlement batch to Kafka without double-charging.") String brief,
        @Size(max = 60) @Schema(example = "10-25k") String budget,
        @Size(max = 5) List<@NotBlank @Size(max = 60) String> interests,
        @Size(max = 80) @Schema(description = "Who is sending: 'website', or the agent's name", example = "claude") String agent,
        @Schema(hidden = true) String website) {

    public boolean isSpam() { return website != null && !website.isBlank(); }
}

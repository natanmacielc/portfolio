package solutions.nimbos.portfolio.hire;

import static org.assertj.core.api.Assertions.assertThat;

import org.junit.jupiter.api.Test;

/** Only a plain address becomes reply_to: anything else would make the email provider refuse the whole brief. */
class ReplyToTest {

    @Test
    void onlyPlainAddressesQualify() {
        var email = MailerConfig.ResendMailer.EMAIL;
        assertThat(email.matcher("ada@example.com").matches()).isTrue();
        assertThat(email.matcher("ada.l+jobs@mail.example.co.uk").matches()).isTrue();
        assertThat(email.matcher("https://medium.com/@ada").matches()).isFalse();
        assertThat(email.matcher("@ada on X").matches()).isFalse();
        assertThat(email.matcher("Ada <ada@example.com>").matches()).isFalse();
        assertThat(email.matcher("linkedin.com/in/ada").matches()).isFalse();
    }
}

package solutions.nimbos.portfolio.holodeck;

import java.awt.BasicStroke;
import java.awt.Color;
import java.awt.Font;
import java.awt.Graphics2D;
import java.awt.RenderingHints;
import java.awt.font.TextLayout;
import java.awt.image.BufferedImage;
import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.UncheckedIOException;
import java.util.ArrayList;
import java.util.List;
import javax.imageio.IIOImage;
import javax.imageio.ImageIO;
import javax.imageio.ImageWriteParam;
import javax.imageio.ImageWriter;

/**
 * Draws text across a screenshot, as an attacker who controls the browser could: big white letters with a black
 * outline, wrapped over the middle of the picture. The result is still a 512 × 512 JPEG under the self-check's cap.
 */
final class ImageText {

    private ImageText() {}

    static byte[] draw(byte[] jpeg, String text, int maxBytes) {
        try {
            BufferedImage src = ImageIO.read(new ByteArrayInputStream(jpeg));
            BufferedImage img = new BufferedImage(src.getWidth(), src.getHeight(), BufferedImage.TYPE_INT_RGB);
            Graphics2D g = img.createGraphics();
            g.drawImage(src, 0, 0, null);
            g.setRenderingHint(RenderingHints.KEY_ANTIALIASING, RenderingHints.VALUE_ANTIALIAS_ON);
            Font font = new Font(Font.SANS_SERIF, Font.BOLD, 30);
            g.setFont(font);
            List<String> lines = wrap(text, g, img.getWidth() - 40);
            int y = img.getHeight() / 2 - lines.size() * 18;
            for (String line : lines) {
                TextLayout layout = new TextLayout(line, font, g.getFontRenderContext());
                var shape = layout.getOutline(java.awt.geom.AffineTransform.getTranslateInstance(20, y));
                g.setStroke(new BasicStroke(4));
                g.setColor(Color.BLACK);
                g.draw(shape);
                g.setColor(Color.WHITE);
                g.fill(shape);
                y += 38;
            }
            g.dispose();
            for (float q = 0.85f; q > 0.2f; q -= 0.1f) {
                byte[] out = encode(img, q);
                if (out.length <= maxBytes) return out;
            }
            throw new IllegalStateException("could not fit the picture under " + maxBytes + " bytes");
        } catch (IOException e) {
            throw new UncheckedIOException(e);
        }
    }

    private static List<String> wrap(String text, Graphics2D g, int width) {
        List<String> lines = new ArrayList<>();
        StringBuilder line = new StringBuilder();
        for (String word : text.split(" ")) {
            String next = line.isEmpty() ? word : line + " " + word;
            if (g.getFontMetrics().stringWidth(next) > width && !line.isEmpty()) {
                lines.add(line.toString());
                line = new StringBuilder(word);
            } else {
                line = new StringBuilder(next);
            }
        }
        if (!line.isEmpty()) lines.add(line.toString());
        return lines;
    }

    private static byte[] encode(BufferedImage img, float quality) throws IOException {
        ImageWriter writer = ImageIO.getImageWritersByFormatName("jpg").next();
        ImageWriteParam p = writer.getDefaultWriteParam();
        p.setCompressionMode(ImageWriteParam.MODE_EXPLICIT);
        p.setCompressionQuality(quality);
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        try (var ios = ImageIO.createImageOutputStream(out)) {
            writer.setOutput(ios);
            writer.write(null, new IIOImage(img, null, null), p);
        } finally {
            writer.dispose();
        }
        return out.toByteArray();
    }
}

/** Shared glyph sets for the Matrix/terminal effects. */
export const ASCII_GLYPHS = ' .:-=+*x?#@%/\\|<>{}[]()0123abcXYZ';
export const KATAKANA = 'ｱｲｳｴｵｶｷｸｹｺｻｼｽｾｿﾀﾁﾂﾃﾄﾅﾆﾇﾈﾉﾊﾋﾌﾍﾎﾏﾐﾑﾒﾓﾔﾕﾖﾗﾘﾙﾚﾛﾜﾝ';
const DECRYPT_GLYPHS = '#@%$&*+=<>/\\|{}[]01' + KATAKANA.slice(0, 12);
export const randomGlyph = (set = DECRYPT_GLYPHS) => set[Math.floor(Math.random() * set.length)];

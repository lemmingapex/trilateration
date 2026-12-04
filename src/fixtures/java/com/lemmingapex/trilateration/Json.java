package com.lemmingapex.trilateration;

import java.math.BigDecimal;
import java.math.MathContext;
import java.math.RoundingMode;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/**
 * A minimal JSON writer for the fixtures, so that they need no JSON library.
 *
 * <p>A node is a {@link Map} with string keys (written in insertion order), a {@link List}, a
 * {@link String}, a {@link Boolean}, an {@link Integer} or {@link Long}, a {@link Double},
 * an {@link Exact} number, or {@code null}. Doubles are results and are rounded to
 * {@value #SIGNIFICANT_DIGITS} significant digits; {@link Exact} numbers are inputs and are written
 * as the shortest decimal that parses back to the same double. Both formats depend only on the
 * value, never on the JDK or the locale, so the output is reproducible.
 */
final class Json {

    /**
     * Significant digits of a result. Far finer than any tolerance a comparison needs, and coarse
     * enough that a last-bit difference in {@code Math.sin} between processors, which can reach
     * {@link GeodeticFrame} results, almost never changes the text.
     */
    static final int SIGNIFICANT_DIGITS = 12;

    /** Nodes are written on one line when that fits in this many columns. */
    private static final int LINE_WIDTH = 100;

    private Json() {
    }

    /** An input number, written exactly. Non-finite values are written as the strings "NaN", "Infinity" and "-Infinity". */
    record Exact(double value) {
    }

    static Map<String, Object> object() {
        return new LinkedHashMap<>();
    }

    static List<Object> exact(double[] values) {
        List<Object> list = new ArrayList<>();
        for (double value : values) {
            list.add(new Exact(value));
        }
        return list;
    }

    static List<Object> exact(double[][] values) {
        List<Object> list = new ArrayList<>();
        for (double[] row : values) {
            list.add(exact(row));
        }
        return list;
    }

    static List<Object> rounded(double[] values) {
        List<Object> list = new ArrayList<>();
        for (double value : values) {
            list.add(value);
        }
        return list;
    }

    static List<Object> rounded(double[][] values) {
        List<Object> list = new ArrayList<>();
        for (double[] row : values) {
            list.add(rounded(row));
        }
        return list;
    }

    /** {@return the document, with a final newline} */
    static String write(Object node) {
        StringBuilder out = new StringBuilder();
        write(node, 0, 0, out);
        return out.append('\n').toString();
    }

    /**
     * @param indent the indentation of the node's own line
     * @param column the column at which the node starts (after its key)
     */
    private static void write(Object node, int indent, int column, StringBuilder out) {
        String inline = inline(node);
        if (column + inline.length() <= LINE_WIDTH || !(node instanceof Map || node instanceof List)) {
            out.append(inline);
            return;
        }
        String pad = " ".repeat(indent + 2);
        if (node instanceof Map<?, ?> map) {
            out.append("{\n");
            int i = 0;
            for (Map.Entry<?, ?> entry : map.entrySet()) {
                String key = string((String) entry.getKey()) + ": ";
                out.append(pad).append(key);
                write(entry.getValue(), indent + 2, indent + 2 + key.length(), out);
                out.append(++i < map.size() ? ",\n" : "\n");
            }
            out.append(" ".repeat(indent)).append('}');
        } else {
            List<?> list = (List<?>) node;
            out.append("[\n");
            for (int i = 0; i < list.size(); i++) {
                out.append(pad);
                write(list.get(i), indent + 2, indent + 2, out);
                out.append(i + 1 < list.size() ? ",\n" : "\n");
            }
            out.append(" ".repeat(indent)).append(']');
        }
    }

    private static String inline(Object node) {
        if (node instanceof Map<?, ?> map) {
            List<String> parts = new ArrayList<>();
            for (Map.Entry<?, ?> entry : map.entrySet()) {
                parts.add(string((String) entry.getKey()) + ": " + inline(entry.getValue()));
            }
            return parts.isEmpty() ? "{}" : "{ " + String.join(", ", parts) + " }";
        }
        if (node instanceof List<?> list) {
            List<String> parts = new ArrayList<>();
            for (Object element : list) {
                parts.add(inline(element));
            }
            return "[" + String.join(", ", parts) + "]";
        }
        if (node == null) {
            return "null";
        }
        if (node instanceof String s) {
            return string(s);
        }
        if (node instanceof Boolean || node instanceof Integer || node instanceof Long) {
            return node.toString();
        }
        if (node instanceof Double d) {
            return rounded(d);
        }
        if (node instanceof Exact e) {
            return exact(e.value());
        }
        throw new IllegalArgumentException("Not a JSON node: " + node.getClass());
    }

    private static String rounded(double value) {
        if (!Double.isFinite(value)) {
            throw new IllegalArgumentException("A result is not finite: " + value);
        }
        if (value == 0) {
            return "0";
        }
        return decimal(new BigDecimal(value).round(new MathContext(SIGNIFICANT_DIGITS, RoundingMode.HALF_EVEN)));
    }

    private static String exact(double value) {
        if (Double.isNaN(value)) {
            return "\"NaN\"";
        }
        if (Double.isInfinite(value)) {
            return value > 0 ? "\"Infinity\"" : "\"-Infinity\"";
        }
        if (value == 0) {
            return "0";
        }
        // Double.toString gives the shortest decimal that round-trips (JDK 19 and newer).
        return decimal(new BigDecimal(Double.toString(value)));
    }

    /** Plain notation in the range where JavaScript also prints numbers plainly, otherwise scientific, as in 1e-10. */
    private static String decimal(BigDecimal value) {
        BigDecimal stripped = value.stripTrailingZeros();
        int exponent = stripped.precision() - stripped.scale() - 1;
        return exponent >= -7 && exponent < 21 ? stripped.toPlainString() : stripped.toString().replace('E', 'e');
    }

    private static String string(String s) {
        StringBuilder out = new StringBuilder("\"");
        for (int i = 0; i < s.length(); i++) {
            char c = s.charAt(i);
            switch (c) {
                case '"' -> out.append("\\\"");
                case '\\' -> out.append("\\\\");
                case '\n' -> out.append("\\n");
                default -> {
                    if (c < 0x20) {
                        out.append(String.format("\\u%04x", (int) c));
                    } else {
                        out.append(c);
                    }
                }
            }
        }
        return out.append('"').toString();
    }
}

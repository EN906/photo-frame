package io.github.en906.photoframe;

import java.io.BufferedReader;
import java.io.IOException;
import java.util.Locale;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * What a phone is called in shops, worked out from what the system knows about it. Build.MODEL is often only a
 * code, so the name comes from, in this order: the market name the maker left in the system properties, the
 * public list of certified devices packed into the app (assets/devices), and the code itself.
 * Plain Java without Android classes, so tests/DeviceNameTest.java can check it on a computer.
 */
final class DeviceName {
    /** The list is split into this many files by the hash of the model code; build_android.py does the same. */
    static final int BUCKETS = 128;

    private static final Pattern PROP = Pattern.compile("^\\[([^\\]]+)\\]: \\[(.*)\\]\\s*$");
    private static final Pattern NAME_KEY = Pattern.compile("(?:market|marketing|mkt)[._-]?(?:en)?name$", Pattern.CASE_INSENSITIVE);

    private DeviceName() {
    }

    /** One line of the list: what the makers' records say for a model code. */
    static final class Entry {
        final String brand, name;

        Entry(String brand, String name) {
            this.brand = brand;
            this.name = name;
        }
    }

    /**
     * The market name in the output of getprop, or "" if there is none. Makers use different keys that end alike, and
     * some give a local name next to the international one; the one in Latin letters goes first.
     */
    static String fromProperties(BufferedReader getprop, String model) throws IOException {
        String found = "", line;
        while ((line = getprop.readLine()) != null) {
            Matcher m = PROP.matcher(line);
            if (!m.matches() || !NAME_KEY.matcher(m.group(1)).find()) continue;
            String v = tidy(m.group(2));
            if (isName(v, model) && (found.isEmpty() || latin(v) && !latin(found))) found = v;
        }
        return found;
    }

    static boolean latin(String s) {
        for (int i = 0; i < s.length(); i++) if (s.charAt(i) > 0x24f) return false;
        return true;
    }

    /** A name worth showing: not empty, not a placeholder, not just the model code again. */
    static boolean isName(String v, String model) {
        String s = v.toLowerCase(Locale.ROOT);
        if (s.length() < 2 || s.length() > 60 || s.equalsIgnoreCase(model)) return false;
        return !(s.equals("unknown") || s.equals("null") || s.equals("none") || s.equals("default") || s.equals("0"));
    }

    /** Still the maker's text: names the brand and nobody in particular ("…'s phone", "…的手機"). */
    static boolean unchanged(String s, String brand, String maker) {
        String v = s.toLowerCase(Locale.ROOT);
        if (v.contains("'s ") || v.contains("\u2019s ") || v.contains("\u7684")) return false;
        String b = key(brand == null ? "" : brand), m = key(maker == null ? "" : maker);
        return b.length() > 1 && v.startsWith(b + " ") || m.length() > 1 && v.startsWith(m + " ");
    }

    static String tidy(String s) {
        return s == null ? "" : s.replace('_', ' ').replaceAll("\\s+", " ").trim();
    }

    static int bucket(String model) {
        return (key(model).hashCode() & 0x7fffffff) % BUCKETS;
    }

    static String key(String model) {
        return model.trim().toLowerCase(Locale.ROOT);
    }

    /**
     * Looks a model code up in its file of the list: lines of "code TAB device TAB brand TAB name", the shortest name
     * first. One code can stand for several phones, so the line with the same Build.DEVICE wins; device may be null.
     */
    static Entry fromList(BufferedReader file, String model, String device) throws IOException {
        String want = key(model), line;
        Entry first = null;
        while ((line = file.readLine()) != null) {
            if (!line.startsWith(want + "\t")) continue;
            String[] c = line.split("\t", -1);
            if (c.length < 4) continue;
            Entry e = new Entry(c[2], c[3]);
            if (device != null && device.equalsIgnoreCase(c[1])) return e;
            if (first == null) first = e;
        }
        return first;
    }

    /** The brand as the maker writes it: Build.BRAND, unless the list has the same word with more capitals. */
    static String brand(String buildBrand, String buildMaker, String listed) {
        String b = tidy(buildBrand);
        if (!isName(b, "")) b = tidy(buildMaker);
        if (listed != null && listed.equalsIgnoreCase(b) && capitals(listed) > capitals(b)) b = listed;
        if (b.isEmpty() || capitals(b) > 0) return b;
        return b.length() <= 3 ? b.toUpperCase(Locale.ROOT) : b.substring(0, 1).toUpperCase(Locale.ROOT) + b.substring(1);
    }

    private static int capitals(String s) {
        int n = 0;
        for (int i = 0; i < s.length(); i++) if (Character.isUpperCase(s.charAt(i))) n++;
        return n;
    }

    /** Some model codes are names already and say more than the list ("Maker One" there is "One"). */
    static boolean saysMore(String model, String listed) {
        return key(model).replaceAll("[\\s_-]+", "").contains(key(listed).replaceAll("[\\s_-]+", ""));
    }

    /**
     * Does a list entry belong to a photo with this EXIF maker? Short codes are shared with cameras and between
     * makers, so for those the maker has to be the same; long ones are unique enough.
     */
    static boolean fits(Entry e, String make, String model) {
        if (e == null || saysMore(model, e.name)) return false;
        String a = key(make), b = key(e.brand);
        if (!a.isEmpty() && (b.contains(a) || a.contains(b) || key(e.name).startsWith(a))) return true;
        boolean digit = false;
        for (int i = 0; i < model.length(); i++) digit |= Character.isDigit(model.charAt(i));
        return digit && model.trim().length() >= 7;
    }
}

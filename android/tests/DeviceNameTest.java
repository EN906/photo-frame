package io.github.en906.photoframe;

import java.io.BufferedReader;
import java.io.File;
import java.io.FileInputStream;
import java.io.IOException;
import java.io.InputStreamReader;
import java.io.StringReader;

/**
 * Checks DeviceName on a computer: javac app/src/.../DeviceName.java tests/DeviceNameTest.java, then run it with
 * the folder of the packed list (out/assets/devices) as its argument. See README.md.
 */
public final class DeviceNameTest {
    static int bad;

    static void is(String what, Object got, Object want) {
        boolean ok = want == null ? got == null : want.equals(got);
        if (!ok) bad++;
        System.out.println((ok ? "ok   " : "FAIL ") + what + ": " + got + (ok ? "" : " (expected " + want + ")"));
    }

    static BufferedReader text(String s) {
        return new BufferedReader(new StringReader(s));
    }

    static String prop(String lines, String model) throws IOException {
        return DeviceName.fromProperties(text(lines), model);
    }

    static String find(String lines, String model, String device) throws IOException {
        DeviceName.Entry e = DeviceName.fromList(text(lines), model, device);
        return e == null ? null : e.brand + "/" + e.name;
    }

    public static void main(String[] args) throws IOException {
        // properties: whatever comes before it, the key ends in a market name
        is("market name", prop("[ro.build.id]: [AB]\n[ro.product.marketname]: [Maker 5 Pro]\n", "AB-1234"), "Maker 5 Pro");
        is("dotted key", prop("[ro.vendor.maker.market.name]: [Maker X_Pro]\n", "AB-1234"), "Maker X Pro");
        is("marketing key", prop("[ro.config.marketing_name]: [Maker  Fold 3]\n", "AB-1234"), "Maker Fold 3");
        is("mkt key", prop("[ro.maker.product.mkt_name]: [Maker 10]\n", "AB-1234"), "Maker 10");
        is("empty, then a real one", prop("[ro.a.market.name]: []\n[ro.b.marketname]: [Maker 7]\n", "AB-1234"), "Maker 7");
        is("the international name", prop("[ro.a.market.name]: [\u5ee0\u724c 13]\n[ro.a.market.enname]: [Maker 13]\n", "AB-1234"), "Maker 13");
        is("a local name is better than none", prop("[ro.a.market.name]: [\u5ee0\u724c 13]\n", "AB-1234"), "\u5ee0\u724c 13");
        is("only the code again", prop("[ro.product.marketname]: [AB-1234]\n", "AB-1234"), "");
        is("placeholder", prop("[ro.product.marketname]: [unknown]\n", "AB-1234"), "");
        is("other names stay out", prop("[ro.product.name]: [ab1234]\n[ro.product.model.name]: [x]\n[ro.market.name.url]: [Maker 9]\n", "AB-1234"), "");
        // the list
        String list = "ab-1234\tdev1\tMaker\tMaker 5\nab-1234\tdev2\tMaker\tMaker 5 Lite\nab-12345\tdev3\tMaker\tMaker 6\n";
        is("by code and device", find(list, "AB-1234", "dev2"), "Maker/Maker 5 Lite");
        is("unknown device: the first", find(list, "AB-1234", "devX"), "Maker/Maker 5");
        is("no device given", find(list, "AB-1234", null), "Maker/Maker 5");
        is("longer code is another phone", find(list, "AB-12345", null), "Maker/Maker 6");
        is("not listed", find(list, "AB-123", null), null);
        // brands
        is("capitals from the list", DeviceName.brand("maker", "Maker Inc", "Maker"), "Maker");
        is("capitals from the phone", DeviceName.brand("MAKER", "MAKER", "Maker"), "MAKER");
        is("another brand in the list", DeviceName.brand("Sub", "Maker", "Maker"), "Sub");
        is("small letters only", DeviceName.brand("maker", "x", null), "Maker");
        is("three letters", DeviceName.brand("abc", "x", null), "ABC");
        is("no brand", DeviceName.brand("unknown", "maker", null), "Maker");
        // the phone's own settings
        is("untouched name", DeviceName.unchanged("Maker 5 Pro", "maker", "maker"), true);
        is("somebody's phone", DeviceName.unchanged("Maker's Maker 5", "maker", "maker"), false);
        is("somebody's phone, Chinese", DeviceName.unchanged("Maker \u5c0f\u660e\u7684\u624b\u6a5f", "maker", "maker"), false);
        is("no brand in it", DeviceName.unchanged("Living room", "maker", "maker"), false);
        // photos from other phones
        DeviceName.Entry e = new DeviceName.Entry("Maker", "Maker 5");
        is("short code, same maker", DeviceName.fits(e, "MAKER", "A5"), true);
        is("short code, a camera", DeviceName.fits(e, "Optics", "A5"), false);
        is("long code, sister brand", DeviceName.fits(e, "Mother", "2301AB12CD"), true);
        is("long name without a digit", DeviceName.fits(e, "Optics", "Snapshotter"), false);
        is("model that is a name already", DeviceName.fits(new DeviceName.Entry("Maker", "One"), "Maker", "Maker_One 5G"), false);
        is("nothing found", DeviceName.fits(null, "Maker", "A5"), false);
        if (args.length > 0) list(new File(args[0]));
        System.out.println(bad == 0 ? "all fine" : bad + " failed");
        if (bad > 0) System.exit(1);
    }

    /** Every code of the packed list is found in the file its hash points to. */
    static void list(File dir) throws IOException {
        int n = 0, lost = 0;
        for (File f : dir.listFiles()) {
            try (BufferedReader r = new BufferedReader(new InputStreamReader(new FileInputStream(f), "UTF-8"))) {
                String line;
                while ((line = r.readLine()) != null) {
                    n++;
                    String code = line.split("\t")[0];
                    if (!f.getName().equals(String.format("%02x.txt", DeviceName.bucket(code)))) lost++;
                }
            }
        }
        System.out.println(n + " lines in the list");
        is("lines in the wrong file", lost, 0);
        is("enough lines", n > 20000, true);
    }
}

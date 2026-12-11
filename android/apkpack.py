"""Repack an APK with aligned stored entries and sign it with APK Signature Scheme v2 (RSA PKCS#1 v1.5, SHA-256).

    python3 apkpack.py IN.apk OUT.apk KEY.pem CERT.der [extra_name=path ...]

Stored entries (resources.arsc, images, fonts) start on a 4-byte boundary, as Android 11+ requires for
resources.arsc. The v2 block follows https://source.android.com/docs/security/features/apksigning/v2.
"""
import hashlib
import struct
import sys
import zipfile
import zlib

from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric import padding

STORE_EXT = ('.png', '.jpg', '.jpeg', '.webp', '.woff2', '.arsc')
DOS_TIME, DOS_DATE = 0, (1 << 9) | (1 << 5) | 1  # 1981-01-01 00:00, fixed so builds are reproducible
APK_SIG_V2 = 0x7109871A
RSA_PKCS1_SHA256 = 0x0103


def u16(v): return struct.pack('<H', v)
def u32(v): return struct.pack('<I', v)
def u64(v): return struct.pack('<Q', v)
def lp(b): return u32(len(b)) + b


def build_zip(entries):
    """entries: list of (name, bytes). Returns the zip bytes with stored entries 4-byte aligned."""
    out = bytearray()
    central = bytearray()
    for name, data in entries:
        nb = name.encode('utf-8')
        store = name.endswith(STORE_EXT) or name == 'resources.arsc'
        crc = zlib.crc32(data) & 0xFFFFFFFF
        if store:
            method, body, ver = 0, data, 10
        else:
            co = zlib.compressobj(9, zlib.DEFLATED, -15)
            body = co.compress(data) + co.flush()
            method, ver = 8, 20
        offset = len(out)
        extra = b''
        if store:
            # zipalign-style extra field (0xD935): id, size, alignment, then zero padding
            base = offset + 30 + len(nb) + 6
            pad = (-base) % 4
            extra = u16(0xD935) + u16(2 + pad) + u16(4) + b'\0' * pad
        flags = 0x0800 if any(ord(c) > 127 for c in name) else 0
        out += u32(0x04034B50) + u16(ver) + u16(flags) + u16(method) + u16(DOS_TIME) + u16(DOS_DATE)
        out += u32(crc) + u32(len(body)) + u32(len(data)) + u16(len(nb)) + u16(len(extra)) + nb + extra
        if store:
            assert len(out) % 4 == 0, name
        out += body
        central += u32(0x02014B50) + u16(ver) + u16(ver) + u16(flags) + u16(method) + u16(DOS_TIME) + u16(DOS_DATE)
        central += u32(crc) + u32(len(body)) + u32(len(data)) + u16(len(nb)) + u16(0) + u16(0) + u16(0) + u16(0)
        central += u32(0) + u32(offset) + nb
    cd_off = len(out)
    out += central
    out += u32(0x06054B50) + u16(0) + u16(0) + u16(len(entries)) + u16(len(entries)) + u32(len(central)) + u32(cd_off) + u16(0)
    return bytes(out)


def chunk_digest(sections):
    digests = []
    for sect in sections:
        for i in range(0, len(sect), 1 << 20):
            c = sect[i:i + (1 << 20)]
            digests.append(hashlib.sha256(b'\xa5' + u32(len(c)) + c).digest())
    return hashlib.sha256(b'\x5a' + u32(len(digests)) + b''.join(digests)).digest()


def sign_v2(apk, key, cert_der):
    eocd = len(apk) - 22
    assert apk[eocd:eocd + 4] == u32(0x06054B50), 'EOCD must be the last 22 bytes (no zip comment)'
    cd_size, cd_off = struct.unpack('<II', apk[eocd + 12:eocd + 20])
    assert cd_off + cd_size == eocd
    entries, cd, end = apk[:cd_off], apk[cd_off:eocd], apk[eocd:]
    top = chunk_digest([entries, cd, end])
    pub = key.public_key().public_bytes(serialization.Encoding.DER, serialization.PublicFormat.SubjectPublicKeyInfo)
    signed_data = lp(lp(u32(RSA_PKCS1_SHA256) + lp(top))) + lp(lp(cert_der)) + lp(b'')
    sig = key.sign(signed_data, padding.PKCS1v15(), hashes.SHA256())
    signer = lp(signed_data) + lp(lp(u32(RSA_PKCS1_SHA256) + lp(sig))) + lp(pub)
    value = lp(lp(signer))
    pairs = u64(4 + len(value)) + u32(APK_SIG_V2) + value
    size = len(pairs) + 8 + 16
    block = u64(size) + pairs + u64(size) + b'APK Sig Block 42'
    new_end = end[:16] + u32(cd_off + len(block)) + end[20:]
    return entries + block + cd + new_end


def main():
    src, dst, key_path, cert_path = sys.argv[1:5]
    extra = dict(a.split('=', 1) for a in sys.argv[5:])
    with zipfile.ZipFile(src) as z:
        names = [i.filename for i in z.infolist() if not i.is_dir()]
        entries = [(n, z.read(n)) for n in names if n not in extra]
    for n, p in extra.items():
        entries.append((n, open(p, 'rb').read()))
    # manifest first, as aapt2 and the platform tools write it
    entries.sort(key=lambda e: (e[0] != 'AndroidManifest.xml', e[0] != 'resources.arsc', e[0] != 'classes.dex', e[0]))
    unsigned = build_zip(entries)
    key = serialization.load_pem_private_key(open(key_path, 'rb').read(), password=None)
    cert_der = open(cert_path, 'rb').read()
    open(dst, 'wb').write(sign_v2(unsigned, key, cert_der))
    print('wrote', dst, len(entries), 'entries')


if __name__ == '__main__':
    main()

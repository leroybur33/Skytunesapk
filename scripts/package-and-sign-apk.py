#!/usr/bin/env python3
"""
Packages and signs Skytunes Android release APK with:
- Fresh dist/ web assets bundled into assets/www/
- Version bumped in AndroidManifest.xml (versionName and versionCode)
- v1 JAR Signature (MANIFEST.MF, SKYTUNES.SF, SKYTUNES.RSA via OpenSSL)
- v2 APK Signature Scheme Block (ID 0x7109871a via OpenSSL RSASSA-PKCS1-v1_5)
"""

import os
import sys
import struct
import hashlib
import zipfile
import subprocess
import shutil

ROOT_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
APK_PATH = os.path.join(ROOT_DIR, 'android-dist', 'skytunes.apk')
DIST_DIR = os.path.join(ROOT_DIR, 'dist')
KEYSTORE_FILE = os.path.join(ROOT_DIR, 'android-keystore', 'skytunes-release.jks')
KEY_FILE = os.path.join(ROOT_DIR, 'android-keystore', 'release.key')
CRT_FILE = os.path.join(ROOT_DIR, 'android-keystore', 'release.crt')

NEW_VERSION_NAME = "1.6.7"
NEW_VERSION_CODE = 34

def extract_keys_if_needed():
    if not os.path.exists(KEY_FILE) or not os.path.exists(CRT_FILE):
        print("==> Extracting release key and certificate from keystore...")
        subprocess.run([
            'openssl', 'pkcs12', '-in', KEYSTORE_FILE,
            '-nocerts', '-nodes', '-passin', 'pass:skytunes2026',
            '-out', KEY_FILE
        ], check=True)
        subprocess.run([
            'openssl', 'pkcs12', '-in', KEYSTORE_FILE,
            '-clcerts', '-nokeys', '-passin', 'pass:skytunes2026',
            '-out', CRT_FILE
        ], check=True)

def update_binary_manifest(manifest_bytes: bytearray, old_ver: str, new_ver: str, new_code: int) -> bytearray:
    # 1. Update versionName string in UTF-16LE
    new_u16 = new_ver.encode('utf-16le')
    if new_u16 in manifest_bytes:
        print(f"==> Binary AndroidManifest.xml already has versionName {new_ver}")
    else:
        for old in (old_ver, '1.6.6', '1.6.5', '1.6.4', '1.6.3', '1.6.2', '1.6.1', '1.6.0'):
            old_u16 = old.encode('utf-16le')
            idx = manifest_bytes.find(old_u16)
            if idx != -1 and len(old_u16) == len(new_u16):
                manifest_bytes[idx:idx+len(new_u16)] = new_u16
                print(f"==> Updated binary AndroidManifest.xml versionName to {new_ver}")
                break

    # 2. Update versionCode at attribute offset (offset 0x1048 where type is 0x10 and value is uint32)
    for i in range(len(manifest_bytes) - 8):
        # Look for TYPE_INT_DEC (0x10) header
        if manifest_bytes[i:i+4] == b'\x08\x00\x00\x10':
            val, = struct.unpack_from('<I', manifest_bytes, i + 4)
            if val in (30, 31, 32, 33, 34):
                struct.pack_into('<I', manifest_bytes, i + 4, new_code)
                print(f"==> Binary AndroidManifest.xml versionCode set to {new_code} (was {val}) at {hex(i+4)}")
                break

    return manifest_bytes

def get_der_certificate():
    p = subprocess.run([
        'openssl', 'x509', '-in', CRT_FILE, '-outform', 'DER'
    ], capture_output=True, check=True)
    return p.stdout

def get_der_public_key():
    p = subprocess.run([
        'openssl', 'x509', '-in', CRT_FILE, '-pubkey', '-noout'
    ], capture_output=True, check=True)
    p2 = subprocess.run([
        'openssl', 'pkey', '-pubin', '-outform', 'DER'
    ], input=p.stdout, capture_output=True, check=True)
    return p2.stdout

def sign_data_rsa_sha256(data: bytes) -> bytes:
    p = subprocess.run([
        'openssl', 'dgst', '-sha256', '-sign', KEY_FILE
    ], input=data, capture_output=True, check=True)
    return p.stdout

def build_v2_signature_block(apk_without_sig: bytes) -> bytes:
    # Find EOCD
    eocd_idx = apk_without_sig.rfind(b'PK\x05\x06')
    if eocd_idx == -1:
        raise ValueError("EOCD not found in APK")
    
    cd_offset, = struct.unpack('<I', apk_without_sig[eocd_idx+16:eocd_idx+20])
    sec1 = apk_without_sig[:cd_offset]
    sec3 = apk_without_sig[cd_offset:eocd_idx]
    eocd = bytearray(apk_without_sig[eocd_idx:])

    # We need to know the size of the APK Signing Block to compute the modified EOCD (Section 4)
    # The APK Signing Block size must align with 4096 bytes so that Section 3 is 4096-aligned
    # Let's compute signed_data and signature length first to get exact block size
    cert_der = get_der_certificate()
    pubkey_der = get_der_public_key()

    # Placeholders for iterative size calculation
    # We will do a two-pass calculation for exact EOCD offset
    sig_block_est = 4096
    start_sig_est = len(sec1)
    
    # Update EOCD with start_sig
    struct.pack_into('<I', eocd, 16, start_sig_est)
    sec4 = bytes(eocd)

    CHUNK_SIZE = 1048576
    chunks = []
    for sec in (sec1, sec3, sec4):
        for i in range(0, len(sec), CHUNK_SIZE):
            chunk = sec[i:i+CHUNK_SIZE]
            h = hashlib.sha256(b'\xa5' + struct.pack('<I', len(chunk)) + chunk).digest()
            chunks.append(h)

    all_chunks = b''.join(chunks)
    root_hash = hashlib.sha256(b'\x5a' + struct.pack('<I', len(chunks)) + all_chunks).digest()

    def lp(data: bytes) -> bytes:
        return struct.pack('<I', len(data)) + data

    # 1. Digest entry: algorithm ID 0x0103, length-prefixed root_hash
    digest_entry = struct.pack('<I', 0x0103) + lp(root_hash)
    digests_seq = lp(lp(digest_entry))

    # 2. Certs entry
    certs_seq = lp(lp(cert_der))

    # 3. Additional attributes (empty)
    attrs_seq = lp(b'')

    # Signed data
    signed_data = digests_seq + certs_seq + attrs_seq
    signature = sign_data_rsa_sha256(signed_data)

    sig_entry = struct.pack('<I', 0x0103) + lp(signature)
    sigs_seq = lp(lp(sig_entry))

    signer = lp(signed_data) + sigs_seq + lp(pubkey_der)
    v2_pair_val = lp(lp(signer))

    # v2 ID-value pair: ID = 0x7109871a
    v2_pair = struct.pack('<Q', 4 + len(v2_pair_val)) + struct.pack('<I', 0x7109871a) + v2_pair_val

    # Padding pair (ID 0x42726577) to align the total block size so that:
    # (len(sec1) + total_block_size) is aligned or total_block_size is a multiple of 4096
    # Total block consists of:
    # uint64 size (8 bytes) + pairs + uint64 size (8 bytes) + 16 bytes magic = 32 bytes overhead + len(pairs)
    overhead = 32
    raw_size = overhead + len(v2_pair)
    target_block_size = ((raw_size + 4095) // 4096) * 4096
    pad_needed = target_block_size - raw_size
    if pad_needed < 12: # minimum pair is uint64 len (8) + uint32 id (4) = 12
        target_block_size += 4096
        pad_needed = target_block_size - raw_size

    pad_val_len = pad_needed - 12
    pad_pair = struct.pack('<Q', 4 + pad_val_len) + struct.pack('<I', 0x42726577) + (b'\x00' * pad_val_len)

    all_pairs = v2_pair + pad_pair
    block_size_field = len(all_pairs) + 24 # excludes first size field
    full_block = struct.pack('<Q', block_size_field) + all_pairs + struct.pack('<Q', block_size_field) + b'APK Sig Block 42'

    # Now verify if the start_sig changed
    # start_sig = len(sec1), which is constant!
    # Update EOCD to point to start of CD, which is now len(sec1) + len(full_block)
    final_cd_offset = len(sec1) + len(full_block)
    final_eocd = bytearray(apk_without_sig[eocd_idx:])
    struct.pack_into('<I', final_eocd, 16, final_cd_offset)

    return sec1 + full_block + sec3 + bytes(final_eocd)

def main():
    print(f"==> Packaging Skytunes v{NEW_VERSION_NAME} (versionCode={NEW_VERSION_CODE}) APK...")
    extract_keys_if_needed()

    if not os.path.exists(DIST_DIR):
        print("==> Building dist/ first...")
        subprocess.run(['npm', 'run', 'build'], cwd=ROOT_DIR, check=True)

    # 1. Read base APK
    with zipfile.ZipFile(APK_PATH, 'r') as z_in:
        names = z_in.namelist()
        entries = {}
        for name in names:
            if name.startswith('META-INF/') or name.startswith('assets/www/'):
                continue
            entries[name] = z_in.read(name)

    # 2. Update AndroidManifest.xml
    manifest_bytes = bytearray(entries['AndroidManifest.xml'])
    entries['AndroidManifest.xml'] = bytes(update_binary_manifest(manifest_bytes, '1.6.5', NEW_VERSION_NAME, NEW_VERSION_CODE))

    # 3. Add all files from dist/ to assets/www/
    for root, dirs, files in os.walk(DIST_DIR):
        dirs.sort()
        files.sort()
        for f in files:
            full_path = os.path.join(root, f)
            rel_path = os.path.relpath(full_path, DIST_DIR).replace('\\', '/')
            apk_entry_name = f'assets/www/{rel_path}'
            with open(full_path, 'rb') as fp:
                entries[apk_entry_name] = fp.read()

    # 4. Generate v1 signature (MANIFEST.MF and SKYTUNES.SF)
    # Filter non-META-INF sorted entries
    sorted_entry_names = sorted(entries.keys())

    manifest_mf_lines = ["Manifest-Version: 1.0\r\n"]
    entry_hashes = {}
    for name in sorted_entry_names:
        data = entries[name]
        h_b64 = hashlib.sha256(data).digest()
        import base64
        h_str = base64.b64encode(h_b64).decode('ascii')
        entry_hashes[name] = h_str
        manifest_mf_lines.append(f"Name: {name}\r\nSHA-256-Digest: {h_str}\r\n\r\n")

    manifest_mf_content = "".join(manifest_mf_lines).encode('utf-8')
    manifest_mf_digest = base64.b64encode(hashlib.sha256(manifest_mf_content).digest()).decode('ascii')

    sf_lines = [
        "Signature-Version: 1.0\r\n",
        "Created-By: 1.0 (Android)\r\n",
        f"SHA-256-Digest-Manifest: {manifest_mf_digest}\r\n",
        "X-Android-APK-Signed: 2\r\n\r\n"
    ]
    for name in sorted_entry_names:
        # Per-entry digest in SF is SHA-256 of the corresponding section in MANIFEST.MF
        entry_section = f"Name: {name}\r\nSHA-256-Digest: {entry_hashes[name]}\r\n\r\n".encode('utf-8')
        sec_digest = base64.b64encode(hashlib.sha256(entry_section).digest()).decode('ascii')
        sf_lines.append(f"Name: {name}\r\nSHA-256-Digest: {sec_digest}\r\n\r\n")

    sf_content = "".join(sf_lines).encode('utf-8')

    # Generate SKYTUNES.RSA using openssl cms
    p = subprocess.run([
        'openssl', 'cms', '-sign',
        '-inkey', KEY_FILE,
        '-signer', CRT_FILE,
        '-outform', 'DER',
        '-nosmimecap',
        '-binary'
    ], input=sf_content, capture_output=True, check=True)
    rsa_content = p.stdout

    # Now assemble the ZIP
    # Order: META-INF files first, then sorted entries
    temp_zip_path = APK_PATH + '.tmp.zip'
    with zipfile.ZipFile(temp_zip_path, 'w') as z_out:
        z_out.writestr('META-INF/MANIFEST.MF', manifest_mf_content, compress_type=zipfile.ZIP_DEFLATED)
        z_out.writestr('META-INF/SKYTUNES.SF', sf_content, compress_type=zipfile.ZIP_DEFLATED)
        z_out.writestr('META-INF/SKYTUNES.RSA', rsa_content, compress_type=zipfile.ZIP_DEFLATED)

        for name in sorted_entry_names:
            data = entries[name]
            # Android asset alignment: uncompressed for images, audio, resources
            if name.endswith(('.png', '.jpg', '.jpeg', '.webp', '.arsc', '.wav', '.mp3', '.m4a')):
                compress = zipfile.ZIP_STORED
            else:
                compress = zipfile.ZIP_DEFLATED
            z_out.writestr(name, data, compress_type=compress)

    with open(temp_zip_path, 'rb') as f:
        apk_unsigned_v2 = f.read()
    os.remove(temp_zip_path)

    # 5. Add APK Signature Scheme v2 Block
    final_apk_bytes = build_v2_signature_block(apk_unsigned_v2)

    with open(APK_PATH, 'wb') as f:
        f.write(final_apk_bytes)

    size_mb = len(final_apk_bytes) / (1024 * 1024)
    print(f"==> Successfully packaged and signed Skytunes v{NEW_VERSION_NAME} APK ({size_mb:.2f} MB)!")

if __name__ == '__main__':
    main()

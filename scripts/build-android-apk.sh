#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
ANDROID_DIR="$ROOT_DIR/android-app"
BUILD_DIR="$ROOT_DIR/.android-build"
OUT_DIR="$ROOT_DIR/android-dist"
KEYSTORE_DIR="$ROOT_DIR/android-keystore"
KEYSTORE_FILE="$KEYSTORE_DIR/skytunes-release.jks"

if ! command -v javac >/dev/null 2>&1; then
  for jvm_bin in /usr/lib/jvm/*/bin; do
    if [[ -x "$jvm_bin/javac" ]]; then
      export PATH="$jvm_bin:$PATH"
      break
    fi
  done
fi

find_android_jar() {
  local candidates=(
    "/usr/lib/android-sdk/platforms/android-23/android.jar"
    "/usr/share/java/com.android.android-23.jar"
    "/usr/share/java/android-23.jar"
  )
  for c in "${candidates[@]}"; do
    if [[ -f "$c" ]]; then
      echo "$c"
      return 0
    fi
  done
  local sdk_root="${ANDROID_HOME:-${ANDROID_SDK_ROOT:-}}"
  if [[ -n "$sdk_root" && -d "$sdk_root/platforms" ]]; then
    local found
    found="$(find "$sdk_root/platforms" -maxdepth 2 -name "android.jar" | sort -V | head -n 1 || true)"
    if [[ -n "$found" && -f "$found" ]]; then
      echo "$found"
      return 0
    fi
  fi
  return 1
}

find_sdk_tool() {
  local name="$1"
  if command -v "$name" >/dev/null 2>&1; then
    command -v "$name"
    return 0
  fi
  local sdk_root="${ANDROID_HOME:-${ANDROID_SDK_ROOT:-}}"
  if [[ -n "$sdk_root" && -d "$sdk_root/build-tools" ]]; then
    local found
    found="$(find "$sdk_root/build-tools" -maxdepth 2 -name "$name" -type f | sort -V | tail -n 1 || true)"
    if [[ -n "$found" && -x "$found" ]]; then
      echo "$found"
      return 0
    fi
  fi
  return 1
}

ANDROID_JAR="$(find_android_jar || true)"
if [[ -z "$ANDROID_JAR" || ! -f "$ANDROID_JAR" ]]; then
  echo "Missing android.jar (install libandroid-23-java or set ANDROID_HOME)" >&2
  exit 1
fi

AAPT_BIN="$(find_sdk_tool aapt || true)"
ZIPALIGN_BIN="$(find_sdk_tool zipalign || true)"
APKSIGNER_BIN="$(find_sdk_tool apksigner || true)"
DEX_BIN="$(find_sdk_tool dalvik-exchange || find_sdk_tool dx || true)"

for req_tool in "$AAPT_BIN" "$ZIPALIGN_BIN" "$APKSIGNER_BIN" "$DEX_BIN"; do
  if [[ -z "$req_tool" ]]; then
    echo "Missing required Android build tool (aapt, zipalign, apksigner, dalvik-exchange/dx)" >&2
    exit 1
  fi
done

echo "==> Using android.jar: $ANDROID_JAR"
echo "==> Building Skytunes web bundle (dist/)..."
cd "$ROOT_DIR"
npm run build

echo "==> Preparing Android build workspace..."
rm -rf "$BUILD_DIR"
mkdir -p "$BUILD_DIR/gen" "$BUILD_DIR/obj" "$BUILD_DIR/apk" "$BUILD_DIR/assets/www" "$BUILD_DIR/res" "$OUT_DIR" "$KEYSTORE_DIR"

cp -r "$ROOT_DIR/dist/." "$BUILD_DIR/assets/www/"
cp -r "$ANDROID_DIR/res/." "$BUILD_DIR/res/"

# Generate mipmap launcher icons from PWA 512x512 artwork using ffmpeg
mkdir -p "$BUILD_DIR/res/mipmap-mdpi" "$BUILD_DIR/res/mipmap-hdpi" "$BUILD_DIR/res/mipmap-xhdpi" "$BUILD_DIR/res/mipmap-xxhdpi" "$BUILD_DIR/res/mipmap-xxxhdpi"
ffmpeg -y -loglevel error -i "$ROOT_DIR/public/pwa-512x512.png" -vf scale=48:48 "$BUILD_DIR/res/mipmap-mdpi/ic_launcher.png"
ffmpeg -y -loglevel error -i "$ROOT_DIR/public/pwa-512x512.png" -vf scale=72:72 "$BUILD_DIR/res/mipmap-hdpi/ic_launcher.png"
ffmpeg -y -loglevel error -i "$ROOT_DIR/public/pwa-512x512.png" -vf scale=96:96 "$BUILD_DIR/res/mipmap-xhdpi/ic_launcher.png"
ffmpeg -y -loglevel error -i "$ROOT_DIR/public/pwa-512x512.png" -vf scale=144:144 "$BUILD_DIR/res/mipmap-xxhdpi/ic_launcher.png"
ffmpeg -y -loglevel error -i "$ROOT_DIR/public/pwa-512x512.png" -vf scale=192:192 "$BUILD_DIR/res/mipmap-xxxhdpi/ic_launcher.png"

echo "==> Generating R.java..."
"$AAPT_BIN" package -f -m \
  -J "$BUILD_DIR/gen" \
  -M "$ANDROID_DIR/AndroidManifest.xml" \
  -S "$BUILD_DIR/res" \
  -I "$ANDROID_JAR"

echo "==> Compiling Java sources..."
find "$ANDROID_DIR/src" "$BUILD_DIR/gen" -name "*.java" > "$BUILD_DIR/sources.txt"
javac -source 1.8 -target 1.8 -encoding UTF-8 \
  -bootclasspath "$ANDROID_JAR" \
  -d "$BUILD_DIR/obj" \
  @"$BUILD_DIR/sources.txt"

echo "==> Converting classes to Dalvik DEX..."
"$DEX_BIN" --dex --output="$BUILD_DIR/apk/classes.dex" "$BUILD_DIR/obj"

echo "==> Packaging APK with bundled web assets..."
"$AAPT_BIN" package -f \
  -M "$ANDROID_DIR/AndroidManifest.xml" \
  -S "$BUILD_DIR/res" \
  -A "$BUILD_DIR/assets" \
  -I "$ANDROID_JAR" \
  -F "$BUILD_DIR/skytunes-unaligned.apk" \
  "$BUILD_DIR/apk"

echo "==> Aligning APK..."
"$ZIPALIGN_BIN" -f -p 4 "$BUILD_DIR/skytunes-unaligned.apk" "$BUILD_DIR/skytunes-aligned.apk"

if [[ ! -f "$KEYSTORE_FILE" ]]; then
  echo "==> Generating Skytunes Android release signing keystore..."
  keytool -genkeypair -v \
    -keystore "$KEYSTORE_FILE" \
    -alias skytunes \
    -keyalg RSA \
    -keysize 2048 \
    -validity 10000 \
    -storepass skytunes2026 \
    -keypass skytunes2026 \
    -dname "CN=Skytunes, OU=Mobile, O=Skytunes, L=Orbit, ST=Space, C=US"
fi

echo "==> Signing APK..."
"$APKSIGNER_BIN" sign \
  --ks "$KEYSTORE_FILE" \
  --ks-key-alias skytunes \
  --ks-pass pass:skytunes2026 \
  --key-pass pass:skytunes2026 \
  --out "$OUT_DIR/skytunes.apk" \
  "$BUILD_DIR/skytunes-aligned.apk"

echo "==> Verifying APK signature..."
"$APKSIGNER_BIN" verify --verbose "$OUT_DIR/skytunes.apk"

rm -rf "$BUILD_DIR"
ls -lh "$OUT_DIR/skytunes.apk"

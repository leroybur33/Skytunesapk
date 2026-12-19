#!/usr/bin/env python3
"""
Direct Zero-Gradle Native Android Builder for SkyTunes v2.0.0-native (Build 40).
Compiles 100% pure Kotlin + Jetpack Compose Material 3 + Media3 ExoPlayer + SQLite +
DataStore + Coil + WorkManager + OkHttp + youtubedl-android:0.18.1 + FFmpeg using:
  - Maven POM / Gradle .module direct resolver (no Gradle daemon / AGP RAM bloat)
  - aapt2 compile + link (Android SDK 35)
  - kotlinc 2.0.21 + official JetBrains Compose Compiler Plugin
  - JVM JUnit 4 test runner (SkyTunesNativeTest)
  - Google D8 (scripts/tools/r8.jar)
  - zipalign + apksigner (android-keystore/skytunes-release.jks)
"""
import json
import os
import re
import shutil
import subprocess
import sys
import urllib.request
import xml.etree.ElementTree as ET
import zipfile
from concurrent.futures import ThreadPoolExecutor

ROOT_DIR = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
NATIVE_DIR = os.path.join(ROOT_DIR, "skytunes-native")
APP_DIR = os.path.join(NATIVE_DIR, "app")
SRC_MAIN = os.path.join(APP_DIR, "src", "main")
SRC_TEST = os.path.join(APP_DIR, "src", "test")

WORK_DIR = "/tmp/skytunes-direct-build"
M2_CACHE = "/tmp/skytunes-m2"
ANDROID_JAR = "/opt/android-sdk/platforms/android-35/android.jar"
BUILD_TOOLS = "/opt/android-sdk/build-tools/35.0.0"
AAPT2 = os.path.join(BUILD_TOOLS, "aapt2")
AAPT = os.path.join(BUILD_TOOLS, "aapt")
ZIPALIGN = os.path.join(BUILD_TOOLS, "zipalign")
APKSIGNER = os.path.join(BUILD_TOOLS, "apksigner")
KOTLINC = "/opt/kotlinc/bin/kotlinc"
JAVAC = "/opt/jdk17/bin/javac"
JAVA = "/opt/jdk17/bin/java"
COMPOSE_PLUGIN = "/opt/plugins/compose-compiler-2.0.21.jar"
R8_JAR = os.path.join(ROOT_DIR, "scripts", "tools", "r8.jar")
KEYSTORE = os.path.join(ROOT_DIR, "android-keystore", "skytunes-release.jks")

REPOS = [
    "https://dl.google.com/dl/android/maven2",
    "https://repo1.maven.org/maven2",
]

# Root runtime dependencies (exact parity with app/build.gradle.kts, BOM 2024.10.01 resolved)
ROOT_DEPS = [
    "androidx.core:core-ktx:1.15.0",
    "androidx.lifecycle:lifecycle-runtime-ktx:2.8.7",
    "androidx.lifecycle:lifecycle-runtime-compose-android:2.8.7",
    "androidx.lifecycle:lifecycle-viewmodel-compose-android:2.8.7",
    "androidx.activity:activity-compose:1.9.3",
    "androidx.compose.ui:ui-android:1.7.4",
    "androidx.compose.ui:ui-graphics-android:1.7.4",
    "androidx.compose.foundation:foundation-android:1.7.4",
    "androidx.compose.material3:material3-android:1.3.0",
    "androidx.compose.material:material-icons-core-android:1.7.4",
    "androidx.compose.animation:animation-android:1.7.4",
    "androidx.compose.runtime:runtime-android:1.7.4",
    "androidx.documentfile:documentfile:1.0.1",
    "androidx.palette:palette-ktx:1.0.0",
    "androidx.core:core-splashscreen:1.0.1",
    "androidx.media3:media3-exoplayer:1.5.1",
    "androidx.media3:media3-session:1.5.1",
    "androidx.media3:media3-datasource-okhttp:1.5.1",
    "androidx.media3:media3-common:1.5.1",
    "androidx.datastore:datastore-preferences-android:1.1.1",
    "io.coil-kt:coil-compose:2.7.0",
    "androidx.work:work-runtime-ktx:2.10.0",
    "com.squareup.okhttp3:okhttp:4.12.0",
    "org.jetbrains.kotlinx:kotlinx-coroutines-android:1.9.0",
    "org.jetbrains.kotlinx:kotlinx-coroutines-guava:1.9.0",
    "org.jetbrains.kotlin:kotlin-stdlib:2.0.21",
    "commons-io:commons-io:2.5",
    "org.apache.commons:commons-compress:1.12",
    "com.fasterxml.jackson.core:jackson-databind:2.11.1",
    "io.github.junkfood02.youtubedl-android:library:0.18.1",
    "io.github.junkfood02.youtubedl-android:ffmpeg:0.18.1",
    "io.github.junkfood02.youtubedl-android:common:0.18.1",
]

TEST_DEPS = [
    "junit:junit:4.13.2",
    "org.hamcrest:hamcrest-core:1.3",
    "org.json:json:20240303",
]

SKIP_GA = {
    "org.jetbrains.kotlin:kotlin-stdlib-jdk7",
    "org.jetbrains.kotlin:kotlin-stdlib-jdk8",
    "org.jetbrains.kotlin:kotlin-stdlib-common",
    "androidx.collection:collection-ktx",
    "com.google.guava:listenablefuture",
    "androidx.profileinstaller:profileinstaller",
    "org.jetbrains.kotlin:kotlin-bom",
}


def ver_tuple(v: str):
    cleaned = re.split(r"[-+]", v)[0]
    parts = []
    for p in cleaned.split("."):
        try:
            parts.append(int(p))
        except ValueError:
            parts.append(0)
    return tuple(parts)


def fetch_url(url: str, dest: str) -> bool:
    if os.path.exists(dest) and os.path.getsize(dest) > 0:
        return True
    os.makedirs(os.path.dirname(dest), exist_ok=True)
    tmp = dest + ".part"
    try:
        req = urllib.request.Request(url, headers={"User-Agent": "SkyTunesBuilder/2.0"})
        with urllib.request.urlopen(req, timeout=30) as resp, open(tmp, "wb") as out:
            shutil.copyfileobj(resp, out, 64 * 1024)
        os.replace(tmp, dest)
        return True
    except Exception:
        if os.path.exists(tmp):
            os.remove(tmp)
        return False


def maven_path(g: str, a: str, v: str, ext: str) -> str:
    return f"{g.replace('.', '/')}/{a}/{v}/{a}-{v}.{ext}"


def download_artifact_file(g: str, a: str, v: str, ext: str):
    rel = maven_path(g, a, v, ext)
    dest = os.path.join(M2_CACHE, rel)
    if os.path.exists(dest) and os.path.getsize(dest) > 0:
        return dest
    for repo in REPOS:
        if fetch_url(f"{repo}/{rel}", dest):
            return dest
    return None


def pick_best_module_variant(mod_json: dict):
    variants = mod_json.get("variants", [])
    preferred_names = [
        "releaseVariantReleaseRuntimePublication",
        "releaseRuntimeElements-published",
        "releaseRuntimeElements",
        "androidRuntimeElements-published",
        "androidRuntimeElements",
        "runtimeElements",
        "jvmRuntimeElements-published",
        "jvmRuntimeElements",
    ]
    by_name = {v.get("name"): v for v in variants}
    for name in preferred_names:
        if name in by_name:
            return by_name[name]
    for v in variants:
        vname = v.get("name", "").lower()
        attrs = v.get("attributes", {})
        cat = attrs.get("org.gradle.category", "")
        if cat == "documentation" or "org.gradle.docstype" in attrs:
            continue
        if "sources" in vname or "javadoc" in vname:
            continue
        usage = attrs.get("org.gradle.usage", "")
        if "runtime" in usage and "javadoc" not in usage and "sources" not in usage:
            return v
    return None


def parse_pom_deps(pom_path: str):
    try:
        tree = ET.parse(pom_path)
        root = tree.getroot()
    except Exception:
        return "jar", []
    ns = ""
    if root.tag.startswith("{"):
        ns = root.tag.split("}")[0] + "}"
    pkg_el = root.find(f"{ns}packaging")
    packaging = (pkg_el.text.strip() if pkg_el is not None and pkg_el.text else "jar")

    props = {}
    props_el = root.find(f"{ns}properties")
    if props_el is not None:
        for child in props_el:
            tag = child.tag.replace(ns, "")
            if child.text:
                props[tag] = child.text.strip()
    ver_el = root.find(f"{ns}version")
    if ver_el is not None and ver_el.text:
        props["project.version"] = ver_el.text.strip()

    def resolve_prop(val: str) -> str:
        if not val:
            return ""
        for k, pv in props.items():
            val = val.replace(f"${{{k}}}", pv)
        return val

    deps = []
    deps_el = root.find(f"{ns}dependencies")
    if deps_el is not None:
        for d in deps_el.findall(f"{ns}dependency"):
            scope = (d.findtext(f"{ns}scope") or "compile").strip()
            opt = (d.findtext(f"{ns}optional") or "false").strip().lower()
            if scope in ("test", "provided", "system") or opt == "true":
                continue
            dg = resolve_prop((d.findtext(f"{ns}groupId") or "").strip())
            da = resolve_prop((d.findtext(f"{ns}artifactId") or "").strip())
            dv = resolve_prop((d.findtext(f"{ns}version") or "").strip())
            if dg and da and dv and not dv.startswith("${"):
                # Clean Maven version ranges like [1.7.4] -> 1.7.4
                dv = dv.strip("[]()").split(",")[0].strip()
                if dv:
                    deps.append((dg, da, dv))
    return packaging, deps


def resolve_graph(roots):
    chosen = {}  # "g:a" -> version
    resolved_files = {}  # "g:a" -> (version, local_file_path)
    queue = []
    for coord in roots:
        g, a, v = coord.split(":")
        queue.append((g, a, v))

    visited = set()
    while queue:
        g, a, v = queue.pop(0)
        ga = f"{g}:{a}"
        if ga in SKIP_GA:
            continue
        if ga in chosen and ver_tuple(chosen[ga]) >= ver_tuple(v):
            if (g, a, chosen[ga]) in visited:
                continue
            v = chosen[ga]
        else:
            chosen[ga] = v

        key = (g, a, v)
        if key in visited:
            continue
        visited.add(key)

        # Prefer Gradle .module metadata if available (handles KMP -android redirects cleanly!)
        mod_path = download_artifact_file(g, a, v, "module")
        if mod_path:
            try:
                with open(mod_path, "r", encoding="utf-8") as f:
                    mod = json.load(f)
                variant = pick_best_module_variant(mod)
                if variant:
                    avail = variant.get("available-at")
                    if avail:
                        rg, ra, rv = avail["group"], avail["module"], avail["version"]
                        queue.append((rg, ra, rv))
                        continue
                    files = variant.get("files", [])
                    for fi in files:
                        fname = fi.get("name", "")
                        if fname.endswith(".aar") or fname.endswith(".jar"):
                            ext = "aar" if fname.endswith(".aar") else "jar"
                            # Special arm64 strip for huge youtubedl-android AARs
                            art = download_and_maybe_strip(g, a, v, ext)
                            if art:
                                resolved_files[ga] = (v, art)
                                break
                    for dep in variant.get("dependencies", []):
                        dg = dep.get("group", "")
                        da = dep.get("module", "")
                        ver_obj = dep.get("version", {})
                        dv = ver_obj.get("requires") or ver_obj.get("strictly") or ""
                        dv = dv.strip("[]()").split(",")[0].strip()
                        if dg and da and dv and f"{dg}:{da}" not in SKIP_GA:
                            queue.append((dg, da, dv))
                    continue
            except Exception:
                pass

        # Fallback to Maven POM
        pom_path = download_artifact_file(g, a, v, "pom")
        if not pom_path:
            print(f"  [WARN] Missing POM for {g}:{a}:{v}")
            continue
        packaging, deps = parse_pom_deps(pom_path)
        if packaging in ("jar", "aar", "bundle"):
            ext = "aar" if packaging == "aar" else "jar"
            art = download_and_maybe_strip(g, a, v, ext)
            if art:
                resolved_files[ga] = (v, art)
        for dg, da, dv in deps:
            if f"{dg}:{da}" not in SKIP_GA:
                queue.append((dg, da, dv))

    # Keep only the highest version resolved per g:a
    final_files = []
    for ga, (v, path) in sorted(resolved_files.items()):
        if ga in chosen and chosen[ga] != v:
            # Re-fetch highest chosen version if needed
            g, a = ga.split(":")
            ext = "aar" if path.endswith(".aar") else "jar"
            newer = download_and_maybe_strip(g, a, chosen[ga], ext)
            if newer:
                final_files.append((ga, chosen[ga], newer))
                continue
        final_files.append((ga, v, path))
    return final_files


def download_and_maybe_strip(g: str, a: str, v: str, ext: str):
    if g == "io.github.junkfood02.youtubedl-android" and ext == "aar":
        stripped = os.path.join(M2_CACHE, "stripped", f"{a}-{v}-arm64.aar")
        if os.path.exists(stripped) and os.path.getsize(stripped) > 0:
            return stripped
        raw = download_artifact_file(g, a, v, "aar")
        if not raw:
            return None
        os.makedirs(os.path.dirname(stripped), exist_ok=True)
        with zipfile.ZipFile(raw, "r") as zin, zipfile.ZipFile(stripped, "w", zipfile.ZIP_DEFLATED) as zout:
            for item in zin.infolist():
                if item.filename.startswith("jni/") and not item.filename.startswith("jni/arm64-v8a/"):
                    continue
                zout.writestr(item, zin.read(item.filename))
        os.remove(raw)  # immediately reclaim 4-ABI tmpfs RAM!
        return stripped
    return download_artifact_file(g, a, v, ext)


def run(cmd, cwd=None):
    print("  $", " ".join(cmd[:8]), ("..." if len(cmd) > 8 else ""), flush=True)
    env = os.environ.copy()
    env["JAVA_HOME"] = "/opt/jdk17"
    env["PATH"] = f"/opt/jdk17/bin:/opt/kotlinc/bin:{env.get('PATH', '')}"
    res = subprocess.run(cmd, cwd=cwd, env=env, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True)
    if res.returncode != 0:
        print(res.stdout[-6000:], flush=True)
        raise RuntimeError(f"Command failed ({res.returncode}): {cmd[0]}")
    return res.stdout


def merge_manifests(app_manifest_path: str, aar_manifests: list, out_path: str):
    ANDROID_NS = "http://schemas.android.com/apk/res/android"
    TOOLS_NS = "http://schemas.android.com/tools"
    ET.register_namespace("android", ANDROID_NS)
    ET.register_namespace("tools", TOOLS_NS)

    tree = ET.parse(app_manifest_path)
    root = tree.getroot()
    app_el = root.find("application")

    existing_els = {}
    for tag in ("activity", "service", "receiver", "provider"):
        for el in app_el.findall(tag):
            n = el.get(f"{{{ANDROID_NS}}}name")
            if n:
                existing_els[(tag, n)] = el

    existing_perms = set()
    for el in root.findall("uses-permission"):
        n = el.get(f"{{{ANDROID_NS}}}name")
        if n:
            existing_perms.add(n)

    existing_custom_perms = set()
    for el in root.findall("permission"):
        n = el.get(f"{{{ANDROID_NS}}}name")
        if n:
            existing_custom_perms.add(n)

    def fix_placeholders(el):
        for k, val in list(el.attrib.items()):
            if "${applicationId}" in val:
                el.set(k, val.replace("${applicationId}", "app.skytunes.android"))
            if k.startswith(f"{{{TOOLS_NS}}}"):
                del el.attrib[k]
        for child in list(el):
            fix_placeholders(child)

    fix_placeholders(root)

    for mpath in aar_manifests:
        try:
            mtree = ET.parse(mpath)
            mroot = mtree.getroot()
        except Exception:
            continue
        pkg = mroot.get("package", "")
        for perm in mroot.findall("permission"):
            fix_placeholders(perm)
            pname = perm.get(f"{{{ANDROID_NS}}}name", "")
            if pname and pname not in existing_custom_perms:
                root.insert(0, perm)
                existing_custom_perms.add(pname)
        for perm in mroot.findall("uses-permission"):
            fix_placeholders(perm)
            pname = perm.get(f"{{{ANDROID_NS}}}name", "")
            if pname and pname not in existing_perms:
                root.insert(0, perm)
                existing_perms.add(pname)
        mapp = mroot.find("application")
        if mapp is None:
            continue
        for tag in ("service", "receiver", "provider"):
            for el in mapp.findall(tag):
                name = el.get(f"{{{ANDROID_NS}}}name", "")
                if not name:
                    continue
                if name.startswith(".") and pkg:
                    name = pkg + name
                    el.set(f"{{{ANDROID_NS}}}name", name)
                fix_placeholders(el)
                if (tag, name) in existing_els:
                    target = existing_els[(tag, name)]
                    # Merge missing attributes (e.g. android:exported="false" on SystemForegroundService)
                    for k, val in el.attrib.items():
                        if k not in target.attrib:
                            target.set(k, val)
                    # Merge non-duplicate <meta-data> children (critical for androidx.startup.InitializationProvider)
                    existing_meta = {
                        md.get(f"{{{ANDROID_NS}}}name")
                        for md in target.findall("meta-data")
                    }
                    for md in el.findall("meta-data"):
                        mname = md.get(f"{{{ANDROID_NS}}}name")
                        if mname and mname not in existing_meta:
                            target.append(md)
                            existing_meta.add(mname)
                    continue
                app_el.append(el)
                existing_els[(tag, name)] = el

    # Add versionCode / versionName on manifest root
    root.set(f"{{{ANDROID_NS}}}versionCode", "40")
    root.set(f"{{{ANDROID_NS}}}versionName", "2.0.0-native")
    root.set("package", "app.skytunes.android")

    # Add uses-sdk
    if root.find("uses-sdk") is None:
        sdk_el = ET.Element("uses-sdk")
        sdk_el.set(f"{{{ANDROID_NS}}}minSdkVersion", "26")
        sdk_el.set(f"{{{ANDROID_NS}}}targetSdkVersion", "35")
        root.insert(0, sdk_el)

    tree.write(out_path, encoding="utf-8", xml_declaration=True)


def main():
    print("==> [1/8] Resolving native Maven dependency graph (NO Gradle)...", flush=True)
    if os.path.exists(WORK_DIR):
        shutil.rmtree(WORK_DIR)
    os.makedirs(WORK_DIR, exist_ok=True)

    runtime_artifacts = resolve_graph(ROOT_DEPS)
    test_artifacts = resolve_graph(TEST_DEPS)
    print(f"    Resolved {len(runtime_artifacts)} runtime artifacts + {len(test_artifacts)} test artifacts.", flush=True)

    print("==> [2/8] Extracting AAR classes, resources, manifests, and arm64-v8a native libs...", flush=True)
    deps_dir = os.path.join(WORK_DIR, "deps")
    jni_out = os.path.join(WORK_DIR, "jni", "arm64-v8a")
    services_out = os.path.join(WORK_DIR, "services")
    os.makedirs(deps_dir, exist_ok=True)
    os.makedirs(jni_out, exist_ok=True)
    os.makedirs(services_out, exist_ok=True)

    jars = []
    aar_res_dirs = []
    aar_manifests = []
    aar_packages = set()

    for idx, (ga, ver, path) in enumerate(runtime_artifacts):
        if path.endswith(".jar"):
            jars.append(path)
        elif path.endswith(".aar"):
            sub = os.path.join(deps_dir, f"{idx:03d}_{ga.replace(':', '_')}")
            os.makedirs(sub, exist_ok=True)
            with zipfile.ZipFile(path, "r") as zf:
                zf.extractall(sub)
            cjar = os.path.join(sub, "classes.jar")
            if os.path.exists(cjar) and os.path.getsize(cjar) > 22:
                jars.append(cjar)
            libs_dir = os.path.join(sub, "libs")
            if os.path.isdir(libs_dir):
                for fn in os.listdir(libs_dir):
                    if fn.endswith(".jar"):
                        jars.append(os.path.join(libs_dir, fn))
            res_dir = os.path.join(sub, "res")
            if os.path.isdir(res_dir) and any(os.scandir(res_dir)):
                aar_res_dirs.append((f"{idx:03d}", res_dir))
            man = os.path.join(sub, "AndroidManifest.xml")
            if os.path.exists(man):
                aar_manifests.append(man)
                try:
                    pkg = ET.parse(man).getroot().get("package")
                    if pkg and pkg != "app.skytunes.android":
                        aar_packages.add(pkg)
                except Exception:
                    pass
            arm_dir = os.path.join(sub, "jni", "arm64-v8a")
            if os.path.isdir(arm_dir):
                for fn in os.listdir(arm_dir):
                    if fn.endswith(".so"):
                        shutil.copy2(os.path.join(arm_dir, fn), os.path.join(jni_out, fn))

    # Extract META-INF/services/* from all jars (needed by Coroutines Android MainDispatcher + Coil!)
    service_entries = {}
    for jp in jars:
        try:
            with zipfile.ZipFile(jp, "r") as zf:
                for name in zf.namelist():
                    if name.startswith("META-INF/services/") and not name.endswith("/"):
                        lines = zf.read(name).decode("utf-8", errors="ignore").splitlines()
                        service_entries.setdefault(name, [])
                        for ln in lines:
                            s = ln.strip()
                            if s and not s.startswith("#") and s not in service_entries[name]:
                                service_entries[name].append(s)
        except Exception:
            pass

    print(f"    Extracted {len(jars)} JARs, {len(aar_res_dirs)} AAR res dirs, {len(os.listdir(jni_out))} arm64 .so libs, {len(service_entries)} service providers.", flush=True)

    print("==> [3/8] Merging AndroidManifest.xml & compiling Android resources via aapt2...", flush=True)
    merged_manifest = os.path.join(WORK_DIR, "AndroidManifest.xml")
    merge_manifests(os.path.join(SRC_MAIN, "AndroidManifest.xml"), aar_manifests, merged_manifest)

    compiled_dir = os.path.join(WORK_DIR, "compiled_res")
    os.makedirs(compiled_dir, exist_ok=True)
    res_zips = []

    def compile_res_dir(tag_and_dir):
        tag, rdir = tag_and_dir
        out_zip = os.path.join(compiled_dir, f"res_{tag}.zip")
        res = subprocess.run(
            [AAPT2, "compile", "--dir", rdir, "-o", out_zip],
            stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True
        )
        if res.returncode != 0:
            print(f"    [WARN] aapt2 compile issue in {rdir}: {res.stdout[:300]}")
            return None
        return out_zip

    with ThreadPoolExecutor(max_workers=2) as pool:
        for rz in pool.map(compile_res_dir, aar_res_dirs):
            if rz:
                res_zips.append(rz)
    app_res_zip = compile_res_dir(("app", os.path.join(SRC_MAIN, "res")))
    if not app_res_zip:
        raise RuntimeError("Failed to compile app/src/main/res")

    gen_java_dir = os.path.join(WORK_DIR, "gen_java")
    os.makedirs(gen_java_dir, exist_ok=True)
    res_apk = os.path.join(WORK_DIR, "base-res.apk")

    link_cmd = [
        AAPT2, "link",
        "-I", ANDROID_JAR,
        "--manifest", merged_manifest,
        "--java", gen_java_dir,
        "--auto-add-overlay",
        "--min-sdk-version", "26",
        "--target-sdk-version", "35",
        "--version-code", "40",
        "--version-name", "2.0.0-native",
        "-o", res_apk,
    ]
    if aar_packages:
        link_cmd += ["--extra-packages", ":".join(sorted(aar_packages))]
    if res_zips:
        link_cmd += [res_zips[0]]
        for rz in res_zips[1:]:
            link_cmd += ["-R", rz]
        link_cmd += ["-R", app_res_zip]
    else:
        link_cmd += [app_res_zip]
    run(link_cmd)

    # Write BuildConfig.java
    bc_dir = os.path.join(gen_java_dir, "app", "skytunes", "android")
    os.makedirs(bc_dir, exist_ok=True)
    with open(os.path.join(bc_dir, "BuildConfig.java"), "w") as f:
        f.write(
            'package app.skytunes.android;\n'
            'public final class BuildConfig {\n'
            '  public static final boolean DEBUG = false;\n'
            '  public static final String APPLICATION_ID = "app.skytunes.android";\n'
            '  public static final String BUILD_TYPE = "release";\n'
            '  public static final int VERSION_CODE = 40;\n'
            '  public static final String VERSION_NAME = "2.0.0-native";\n'
            '}\n'
        )

    print("==> [4/8] Compiling generated R.java & BuildConfig.java via javac...", flush=True)
    r_classes = os.path.join(WORK_DIR, "r_classes")
    os.makedirs(r_classes, exist_ok=True)
    java_files = []
    for root_p, _, files in os.walk(gen_java_dir):
        for fn in files:
            if fn.endswith(".java"):
                java_files.append(os.path.join(root_p, fn))
    java_list = os.path.join(WORK_DIR, "java_sources.txt")
    with open(java_list, "w") as f:
        f.write("\n".join(java_files))
    run([JAVAC, "-source", "17", "-target", "17", "-classpath", ANDROID_JAR, "-d", r_classes, f"@{java_list}"])

    print("==> [5/8] Compiling 100% Kotlin + Jetpack Compose via kotlinc 2.0.21 + Compose plugin...", flush=True)
    kt_files = []
    for root_p, _, files in os.walk(os.path.join(SRC_MAIN, "java")):
        for fn in files:
            if fn.endswith(".kt"):
                kt_files.append(os.path.join(root_p, fn))
    kt_files.sort()
    kt_classes = os.path.join(WORK_DIR, "kt_classes")
    os.makedirs(kt_classes, exist_ok=True)

    cp = ":".join([ANDROID_JAR, r_classes] + jars)
    kt_args_file = os.path.join(WORK_DIR, "kt_args.txt")
    with open(kt_args_file, "w") as f:
        f.write(f"-jvm-target\n17\n")
        f.write(f"-module-name\nskytunes-native\n")
        f.write(f"-Xplugin={COMPOSE_PLUGIN}\n")
        f.write(f"-classpath\n{cp}\n")
        f.write(f"-d\n{kt_classes}\n")
        for kf in kt_files:
            f.write(f"{kf}\n")
    run([KOTLINC, "-J-Xmx768m", f"@{kt_args_file}"])
    print(f"    Compiled {len(kt_files)} Kotlin/Compose source files cleanly!", flush=True)

    print("==> [6/8] Compiling & running JVM unit tests (SkyTunesNativeTest)...", flush=True)
    test_jars = [p for _, _, p in test_artifacts if p.endswith(".jar")]
    test_classes = os.path.join(WORK_DIR, "test_classes")
    os.makedirs(test_classes, exist_ok=True)
    test_kt = []
    for root_p, _, files in os.walk(os.path.join(SRC_TEST, "java")):
        for fn in files:
            if fn.endswith(".kt"):
                test_kt.append(os.path.join(root_p, fn))
    # Put org.json BEFORE android.jar so real org.json works on JVM!
    test_cp = ":".join(test_jars + [kt_classes, r_classes] + jars + [ANDROID_JAR])
    run([KOTLINC, "-J-Xmx512m", "-jvm-target", "17", "-classpath", test_cp, "-d", test_classes] + test_kt)
    junit_out = run([JAVA, "-Xmx384m", "-cp", f"{test_classes}:{test_cp}", "org.junit.runner.JUnitCore", "app.skytunes.nativeapp.SkyTunesNativeTest"])
    print(junit_out.strip(), flush=True)

    print("==> [7/8] Running Google D8 to compile bytecode + native libs into classes*.dex...", flush=True)
    app_jar = os.path.join(WORK_DIR, "app-all.jar")
    with zipfile.ZipFile(app_jar, "w", zipfile.ZIP_STORED) as zf:
        for base_dir in (kt_classes, r_classes):
            for root_p, _, files in os.walk(base_dir):
                for fn in files:
                    if fn.endswith(".class"):
                        full = os.path.join(root_p, fn)
                        zf.write(full, os.path.relpath(full, base_dir))

    dex_dir = os.path.join(WORK_DIR, "dex")
    os.makedirs(dex_dir, exist_ok=True)
    # Build a class-deduplicated deps JAR (keeping first/newest definition) so D8 never fails on overlapping AndroidX KTX/JVM jars
    seen_classes = set()
    with zipfile.ZipFile(app_jar, "r") as az:
        for name in az.namelist():
            if name.endswith(".class"):
                seen_classes.add(name)

    # Sort JARs so newer/main artifacts take priority over legacy -ktx/-java8 shims
    def jar_priority(p: str):
        base = os.path.basename(p).lower()
        if "java8" in base or "ktx" in base or "common" in base:
            return (1, p)
        return (0, p)

    deps_jar = os.path.join(WORK_DIR, "deps-dedup.jar")
    dup_count = 0
    with zipfile.ZipFile(deps_jar, "w", zipfile.ZIP_STORED) as dz:
        for jp in sorted(set(jars), key=jar_priority):
            with zipfile.ZipFile(jp, "r") as zf:
                for item in zf.infolist():
                    if not item.filename.endswith(".class"):
                        continue
                    if item.filename == "module-info.class" or item.filename.endswith("/module-info.class"):
                        continue
                    if item.filename in seen_classes:
                        dup_count += 1
                        continue
                    seen_classes.add(item.filename)
                    dz.writestr(item.filename, zf.read(item.filename))
    print(f"    Prepared {len(seen_classes)} unique .class entries for D8 ({dup_count} duplicate shim classes skipped).", flush=True)

    d8_args_file = os.path.join(WORK_DIR, "d8_args.txt")
    with open(d8_args_file, "w") as f:
        f.write("--release\n--min-api\n26\n")
        f.write(f"--lib\n{ANDROID_JAR}\n")
        f.write(f"--output\n{dex_dir}\n")
        f.write(f"{app_jar}\n")
        f.write(f"{deps_jar}\n")
    run([JAVA, "-Xmx1024m", "-XX:+UseSerialGC", "-cp", R8_JAR, "com.android.tools.r8.D8", f"@{d8_args_file}"])
    dex_files = sorted(fn for fn in os.listdir(dex_dir) if fn.endswith(".dex"))
    print(f"    Generated {len(dex_files)} Dalvik DEX file(s): {', '.join(dex_files)}", flush=True)

    print("==> [8/8] Packaging, aligning, and signing release APK (v2.0.0-native build 40)...", flush=True)
    unsigned_apk = os.path.join(WORK_DIR, "skytunes-unsigned.apk")
    shutil.copy2(res_apk, unsigned_apk)
    with zipfile.ZipFile(unsigned_apk, "a") as zf:
        for df in dex_files:
            zf.write(os.path.join(dex_dir, df), df, compress_type=zipfile.ZIP_DEFLATED)
        for fn in sorted(os.listdir(jni_out)):
            # Store native .so files compressed with legacy packaging (extractNativeLibs=true)
            zf.write(os.path.join(jni_out, fn), f"lib/arm64-v8a/{fn}", compress_type=zipfile.ZIP_DEFLATED)
        for svc_path, providers in service_entries.items():
            zf.writestr(svc_path, "\n".join(providers) + "\n", compress_type=zipfile.ZIP_DEFLATED)
        # Bundle essential runtime classpath resources (e.g. OkHttp publicsuffixes.gz, Kotlin builtins)
        seen_res = set(zf.namelist())
        for jp in sorted(set(jars)):
            with zipfile.ZipFile(jp, "r") as jz:
                for item in jz.infolist():
                    fn = item.filename
                    if fn in seen_res or item.is_dir():
                        continue
                    if fn.endswith("publicsuffixes.gz") or fn.endswith(".kotlin_builtins"):
                        zf.writestr(fn, jz.read(fn), compress_type=zipfile.ZIP_DEFLATED)
                        seen_res.add(fn)

    aligned_apk = os.path.join(WORK_DIR, "skytunes-aligned.apk")
    run([ZIPALIGN, "-f", "-p", "4", unsigned_apk, aligned_apk])

    out_dir = os.path.join(ROOT_DIR, "native-dist")
    persist_dir = "/root/.skytunes/native-apk-release"
    os.makedirs(out_dir, exist_ok=True)
    os.makedirs(persist_dir, exist_ok=True)

    signed_apk = os.path.join(persist_dir, "skytunes-v2.0.0-native.apk")
    run([
        APKSIGNER, "sign",
        "--ks", KEYSTORE,
        "--ks-key-alias", "skytunes",
        "--ks-pass", "pass:skytunes2026",
        "--key-pass", "pass:skytunes2026",
        "--out", signed_apk,
        aligned_apk,
    ])
    verify_out = run([APKSIGNER, "verify", "--verbose", signed_apk])
    print(verify_out.strip(), flush=True)

    shutil.copy2(signed_apk, os.path.join(out_dir, "skytunes-v2.0.0-native.apk"))
    size_bytes = os.path.getsize(signed_apk)
    meta = {
        "versionName": "2.0.0-native",
        "versionCode": 40,
        "sizeBytes": size_bytes,
        "packageName": "app.skytunes.android",
        "abi": "arm64-v8a",
        "stack": "Kotlin + Jetpack Compose Material 3 + Media3 ExoPlayer + SQLite + Coil + WorkManager + youtubedl-android 0.18.1",
        "zeroWebView": True,
    }
    for d in (out_dir, persist_dir):
        with open(os.path.join(d, "skytunes-v2.0.0-native.apk.meta.json"), "w") as f:
            json.dump(meta, f, indent=2)

    print(f"SUCCESS! Signed native APK ready: {signed_apk} ({size_bytes:,} bytes / {size_bytes / 1048576:.2f} MB)", flush=True)


if __name__ == "__main__":
    main()

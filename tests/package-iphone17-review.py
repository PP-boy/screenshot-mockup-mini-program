"""生成并验证项目根目录唯一审阅包；候选包通过后才原子替换。"""
from __future__ import annotations

import datetime as dt
import hashlib
import json
import os
from pathlib import Path
import shutil
import subprocess
import tempfile
import zipfile


ROOT = Path(__file__).resolve().parents[1]
PACKAGE_ROOT_NAME = "截图出片"
FINAL_ZIP = ROOT / "截图出片_最新审阅包.zip"
ROLLBACK_ZIPS = ROOT / "回滚备份" / "历史审阅包"
DOCS = ROOT / "_review" / "current-delivery-docs"
RESULTS = ROOT / "_review" / "current-results"
OFFICIAL = ROOT / "_review" / "2026-10-18-iphone17-official"
OLD_RESULTS = ROOT / "_review" / "2026-10-18-iphone17" / "rendered"
CURRENT_EVIDENCE = ROOT / "_review" / "current-evidence"

DEFAULT_NODE = Path(
    "/Users/pp/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/bin/node"
)
DEFAULT_NODE_PATH = Path(
    "/Users/pp/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules"
)


def sha256(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as stream:
        for chunk in iter(lambda: stream.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()


def run(command: list[str], *, env: dict[str, str] | None = None) -> str:
    result = subprocess.run(
        command,
        cwd=ROOT,
        env=env,
        text=True,
        stdout=subprocess.PIPE,
        stderr=subprocess.STDOUT,
        check=False,
    )
    if result.returncode != 0:
        raise RuntimeError(
            f"命令失败（{result.returncode}）：{' '.join(command)}\n{result.stdout}"
        )
    return result.stdout


def add_tree(paths: list[Path], directory: Path) -> None:
    paths.extend(
        sorted(
            file
            for file in directory.rglob("*")
            if file.is_file()
            and "node_modules" not in file.parts
            and "miniprogram_npm" not in file.parts
            and "__pycache__" not in file.parts
        )
    )


def collect_source_files() -> list[Path]:
    files = [
        ROOT / ".gitignore",
        ROOT / "AGENTS.md",
        ROOT / "README.md",
        ROOT / "app.js",
        ROOT / "app.json",
        ROOT / "app.wxss",
        ROOT / "package.json",
        ROOT / "pnpm-lock.yaml",
        ROOT / "project.config.json",
        ROOT / "sitemap.json",
    ]
    for directory in [ROOT / "pages", ROOT / "packages", ROOT / "utils", ROOT / "cloudfunctions"]:
        add_tree(files, directory)

    # 只打入运行代码实际引用的 Pro 素材，以及分包中的官方标准版 PNG 和派生遮罩。
    add_tree(files, ROOT / "assets" / "device-frames" / "v1.0" / "transparent")

    for name in [
        "generate-iphone17-frames.js",
        "iphone17-render.test.js",
        "iphone17-flow.test.js",
        "iphone17-frame-cache.test.js",
        "crop-settings.test.js",
        "editor-footer-actions.test.js",
        "home-safety-status.test.js",
        "app-startup-guard.test.js",
        "image-safety-cleanup.test.js",
        "static-import-check.test.js",
        "v0.2.0-regression.test.js",
        "package-iphone17-review.py",
    ]:
        files.append(ROOT / "tests" / name)
    files.append(ROOT / "_review" / "build_review_package.sh")
    missing = [str(path) for path in files if not path.is_file()]
    if missing:
        raise RuntimeError(f"待打包源码缺失：{missing}")
    return sorted(set(files))


def verify_official_bytes() -> dict[str, str]:
    colors = {
        "black": "Black",
        "white": "White",
        "mist-blue": "Mist Blue",
        "sage": "Sage",
        "lavender": "Lavender",
    }
    source_dir = OFFICIAL / "extracted" / "Bezel-iPhone-17" / "PNG" / "iPhone 17"
    hashes: dict[str, str] = {}
    for color_id, official_name in colors.items():
        runtime_dir = (
            ROOT
            / "packages"
            / f"iphone17-{color_id}"
            / "assets"
            / "device-frames"
            / "v1.2"
            / "official"
            / "iphone-17"
        )
        for orientation in ["Portrait", "Landscape"]:
            original = source_dir / f"iPhone 17 - {official_name} - {orientation}.png"
            runtime = runtime_dir / f"{color_id}-{orientation.lower()}.png"
            if original.read_bytes() != runtime.read_bytes():
                raise RuntimeError(f"运行素材不是官方原文件的原字节复制：{runtime.name}")
            hashes[runtime.relative_to(ROOT).as_posix()] = sha256(runtime)

        for orientation in ["portrait", "landscape"]:
            measured = OFFICIAL / "measurements" / f"screen-mask-{orientation}.png"
            runtime = runtime_dir / measured.name
            if measured.read_bytes() != runtime.read_bytes():
                raise RuntimeError(f"运行遮罩与实测证据不一致：{runtime.name}")
            hashes[runtime.relative_to(ROOT).as_posix()] = sha256(runtime)
    return hashes


def verify_pro_unchanged() -> dict[str, str]:
    hashes: dict[str, str] = {}
    for path in sorted((ROOT / "assets/device-frames/v1.0/transparent").glob("*.png")):
        relative = path.relative_to(ROOT).as_posix()
        head_bytes = subprocess.run(
            ["git", "show", f"HEAD:{relative}"],
            cwd=ROOT,
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            check=True,
        ).stdout
        if head_bytes != path.read_bytes():
            raise RuntimeError(f"iPhone 17 Pro 原素材发生变化：{relative}")
        hashes[relative] = sha256(path)
    return hashes


def copy_file(source: Path, destination: Path) -> None:
    destination.parent.mkdir(parents=True, exist_ok=True)
    shutil.copy2(source, destination)


def write_json(path: Path, value: object) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(value, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")


def verify_candidate(candidate: Path, expected_source_hashes: dict[str, str]) -> dict[str, object]:
    with zipfile.ZipFile(candidate) as archive:
        bad = archive.testzip()
        if bad:
            raise RuntimeError(f"ZIP CRC 校验失败：{bad}")
        names = archive.namelist()
        if any(name.startswith("/") or ".." in Path(name).parts for name in names):
            raise RuntimeError("ZIP 内存在不安全路径")
        lowered = [name.lower() for name in names]
        forbidden = [
            name for name in lowered
            if name.endswith((".dmg", ".psd"))
            or "/node_modules/" in name
            or "project.private.config" in name
            or "/回滚备份/" in name
            or name.endswith(".env")
        ]
        if forbidden:
            raise RuntimeError(f"ZIP 含禁止内容：{forbidden}")

    with tempfile.TemporaryDirectory(prefix="review-verify-") as verify_name:
        verify_dir = Path(verify_name)
        with zipfile.ZipFile(candidate) as archive:
            archive.extractall(verify_dir)
        package_root = verify_dir / PACKAGE_ROOT_NAME
        checksum_file = package_root / "SHA256SUMS.txt"
        listed: dict[str, str] = {}
        for line in checksum_file.read_text(encoding="utf-8").splitlines():
            digest, relative = line.split("  ", 1)
            listed[relative] = digest
            actual = sha256(package_root / relative)
            if actual != digest:
                raise RuntimeError(f"解压后 SHA-256 不一致：{relative}")
        actual_payload = {
            file.relative_to(package_root).as_posix()
            for file in package_root.rglob("*")
            if file.is_file() and file.name != "SHA256SUMS.txt"
        }
        if actual_payload != set(listed):
            raise RuntimeError("解压后的文件清单与 SHA256SUMS.txt 不一致")
        for relative, expected in expected_source_hashes.items():
            packaged = package_root / "源码" / relative
            if sha256(packaged) != expected:
                raise RuntimeError(f"包内源码与本轮最终工作区不一致：{relative}")
        return {
            "zip_sha256": sha256(candidate),
            "zip_bytes": candidate.stat().st_size,
            "verified_files": len(actual_payload) + 1,
        }


def main() -> None:
    node = Path(os.environ.get("NODE_BINARY", str(DEFAULT_NODE)))
    if not node.is_file():
        found = shutil.which("node")
        if not found:
            raise RuntimeError("未找到 Node.js")
        node = Path(found)
    test_env = os.environ.copy()
    test_env["NODE_PATH"] = os.environ.get("NODE_PATH", str(DEFAULT_NODE_PATH))

    test_commands = [
        [str(node), "tests/generate-iphone17-frames.js"],
        [str(node), "tests/v0.2.0-regression.test.js"],
        [str(node), "tests/crop-settings.test.js"],
        [str(node), "tests/editor-footer-actions.test.js"],
        [str(node), "tests/home-safety-status.test.js"],
        [str(node), "tests/app-startup-guard.test.js"],
        [str(node), "tests/image-safety-cleanup.test.js"],
        [str(node), "tests/iphone17-frame-cache.test.js"],
        [str(node), "tests/static-import-check.test.js"],
        [str(node), "--expose-gc", "tests/iphone17-render.test.js"],
        [str(node), "tests/iphone17-flow.test.js"],
    ]
    test_sections = []
    for command in test_commands:
        output = run(command, env=test_env)
        test_sections.append(f"$ {' '.join(command)}\n{output.rstrip()}\n")
    run(["git", "diff", "--check"])

    official_hashes = verify_official_bytes()
    pro_hashes = verify_pro_unchanged()
    source_files = collect_source_files()
    source_hashes = {
        path.relative_to(ROOT).as_posix(): sha256(path)
        for path in source_files
    }
    branch = run(["git", "branch", "--show-current"]).strip()
    head = run(["git", "rev-parse", "HEAD"]).strip()
    git_status = run(["git", "status", "--short", "--untracked-files=all"])
    now = dt.datetime.now().astimezone()

    with tempfile.TemporaryDirectory(prefix="review-package-") as temp_name:
        temp = Path(temp_name)
        package_root = temp / PACKAGE_ROOT_NAME
        source_root = package_root / "源码"
        evidence_root = package_root / "验证证据"
        review_root = package_root / "审阅说明"

        for source in source_files:
            copy_file(source, source_root / source.relative_to(ROOT))
        for source in sorted(DOCS.glob("*.md")):
            copy_file(source, review_root / source.name)

        license_dir = OFFICIAL / "extracted" / "Bezel-iPhone-17"
        copy_file(
            license_dir / "Apple Design Resources License.rtf",
            review_root / "来源与许可" / "Apple Design Resources License.rtf",
        )
        copy_file(
            license_dir / "Apple Design Resources License.txt",
            review_root / "来源与许可" / "Apple Design Resources License.txt",
        )
        copy_file(OFFICIAL / "核查报告.md", review_root / "来源与许可" / "官方素材核查报告.md")

        evidence_files = {
            OFFICIAL / "preview" / "04-官方五色原图-Portrait与Landscape.png": "官方五色原图对照.png",
            OFFICIAL / "preview" / "05-官方五色截图贴合实测.png": "官方五色贴合实测.png",
            OLD_RESULTS / "comparison.png": "旧版自绘样机对照.png",
            RESULTS / "rendered" / "comparison.png": "新版官方样机对照.png",
            RESULTS / "rendered" / "iphone-17-mist-blue-landscape-cover.png": "实际合成-青雾蓝横版-Cover.png",
            RESULTS / "rendered" / "iphone-17-lavender-portrait-safe.png": "实际合成-薰衣草紫竖版-Safe.png",
            RESULTS / "rendered" / "actual-crop-iphone17-portrait-50pct.png": "实际裁切-iPhone17竖版-50pct.png",
            CURRENT_EVIDENCE / "simulator-crop-2026-11-21" / "01-横裁转竖-横屏偏侧裁切.png": "模拟器裁切方向切换/01-横裁转竖-横屏偏侧裁切.png",
            CURRENT_EVIDENCE / "simulator-crop-2026-11-21" / "02-横裁转竖-竖屏编辑预览.png": "模拟器裁切方向切换/02-横裁转竖-竖屏编辑预览.png",
            CURRENT_EVIDENCE / "simulator-crop-2026-11-21" / "03-横裁转竖-竖屏映射选区.png": "模拟器裁切方向切换/03-横裁转竖-竖屏映射选区.png",
            CURRENT_EVIDENCE / "simulator-crop-2026-11-21" / "04-竖裁转横-竖屏偏侧裁切.png": "模拟器裁切方向切换/04-竖裁转横-竖屏偏侧裁切.png",
            CURRENT_EVIDENCE / "simulator-crop-2026-11-21" / "05-竖裁转横-横屏编辑预览.png": "模拟器裁切方向切换/05-竖裁转横-横屏编辑预览.png",
            CURRENT_EVIDENCE / "simulator-crop-2026-11-21" / "06-竖裁转横-横屏映射选区.png": "模拟器裁切方向切换/06-竖裁转横-横屏映射选区.png",
            OLD_RESULTS / "验收_iPhone17_横屏裁切方向切换.png": "模拟器裁切方向切换/实际导出-横裁转竖-1779x1350.png",
            OLD_RESULTS / "验收_iPhone17_竖屏裁切切横屏.png": "模拟器裁切方向切换/实际导出-竖裁转横-2760x867.png",
        }
        for source, name in evidence_files.items():
            if not source.is_file():
                raise RuntimeError(f"缺少对照或合成证据：{source}")
            copy_file(source, evidence_root / "对照与合成" / name)

        (evidence_root / "自动测试完整输出.txt").write_text(
            "\n".join(test_sections), encoding="utf-8"
        )
        baseline = {
            "generated_at": now.isoformat(),
            "git_branch": branch,
            "git_head": head,
            "working_tree_note": "包含项目负责人已确认的既有未提交工作；本包快照以打包时工作区文件为准。",
            "git_status_short": git_status.splitlines(),
            "source_file_sha256": source_hashes,
            "official_runtime_asset_sha256": official_hashes,
            "iphone17_pro_assets_unchanged_from_head": pro_hashes,
            "uploaded": False,
            "last_uploaded_version": "0.2.0",
            "upload_result": "此前 0.2.0 开发版曾于 2026-11-02 22:36 上传成功；本次后台检测期间继续添加、保存前按所选范围等待安全检测及既有本地修改仅在本地工作区和审阅包中，未上传、未提交审核或发布。",
            "github_pushed": False,
            "pull_request_created": False,
            "submitted_for_review": False,
            "published": False,
        }
        write_json(evidence_root / "当前代码基线.json", baseline)

        payload_before_manifest = sorted(
            file.relative_to(package_root).as_posix()
            for file in package_root.rglob("*")
            if file.is_file()
        )
        manifest = {
            "package_name": FINAL_ZIP.name,
            "generated_at": now.isoformat(),
            "status": {
                "frame_switch_update_2026_11_30": "用户确认旧路由版标准版切入成功，但切色仍有加载。新增同页异步资源准备/固定12文件缓存/加载节点保留。模拟器新链路 resource-failed，Mac锁屏前尚未取得具体原因；最终双层版待复测。真机流畅度、弱网和PNG对照未验证，不能交付发布。",
                "frame_switch_update_2026_11_29": "标准版入口移除小游戏手动分包 API 依赖，改由当前包提交或 redirectTo 按需加载；158 项本地页面流转通过。模拟器选图受阻，真实编辑页、同一台 iPhone 与 PNG 对照尚未验收，不可宣称闪白完全修复。",
                "integrated_in_runtime": "iPhone 17 官方五色横竖 PNG、精确遮罩、统一横屏方向、预览与导出链路；五色素材按颜色分包，保留官方原文件原字节；可选逐图最终成片裁切与主预览同步；裁切在方向切换时按方向无关基准映射并保持有效；图片安全检测严格按上传成功后显示云端检查。编辑页可在检测未结束时继续通过“＋ 添加”选择图片（最多 9 张），新图即时预览后按添加批次进入后台检测队列且不扩大既有并发预算；保存当前或全部仅在所选范围内每张均通过后才开始导出。清理仅处理带所有权标记的检测副本，失败或接口不可用均如实记录且不阻塞编辑/保存",
                "plan_only": "取得发布授权后的发布合规方案",
                "not_verified": "2026-11-23 同一台 iPhone 的页面证据显示：4 张图片中 3 张已通过时，第 4 张显示后台云端分片检查 2/9 至 5/9，“＋ 添加”仍可用，保存按钮显示安全检测中；另一次 3 图批量保存显示正在保存 3/3。该记录不等同于用户在 3/4 时点击保存后自动续导出的完整真机闭环，也未覆盖拒绝、超时、失败重选或 Android。该机本地检测副本主动清理返回 permission-denied 并重试失败，原图预览、编辑和 PNG 保存正常；具体路径类别和系统清理时机待确认。用户真机导出样本因隐私规则未打入本包。",
            },
            "test_summary": {
                "official_pngs": 10,
                "derived_mask_geometries": 2,
                "runtime_mask_copies": 10,
                "canvas_compositions": 144,
                "page_flow_assertions": 172,
                "frame_cache_assertions": 38,
                "crop_assertions": 183,
                "editor_footer_action_assertions": 31,
                "home_safety_status_assertions": 58,
                "app_startup_guard_assertions": 8,
                "image_safety_cleanup_assertions": 45,
                "regression_assertions": 449,
                "static_import_checks": "pass",
            },
            "payload_files": payload_before_manifest,
        }
        write_json(package_root / "文件清单.json", manifest)

        checksum_entries = []
        for file in sorted(package_root.rglob("*")):
            if file.is_file() and file.name != "SHA256SUMS.txt":
                checksum_entries.append(
                    f"{sha256(file)}  {file.relative_to(package_root).as_posix()}"
                )
        (package_root / "SHA256SUMS.txt").write_text(
            "\n".join(checksum_entries) + "\n", encoding="utf-8"
        )

        candidate = temp / FINAL_ZIP.name
        with zipfile.ZipFile(candidate, "w", zipfile.ZIP_DEFLATED, compresslevel=9) as archive:
            for file in sorted(package_root.rglob("*")):
                if file.is_file():
                    archive.write(file, file.relative_to(temp).as_posix())

        verification = verify_candidate(candidate, source_hashes)

        ROLLBACK_ZIPS.mkdir(parents=True, exist_ok=True)
        previous_backup = None
        if FINAL_ZIP.exists():
            stamp = now.strftime("%Y%m%d-%H%M%S-%f")
            previous_backup = ROLLBACK_ZIPS / f"{stamp}-固定包替换前.zip"
            if previous_backup.exists():
                raise RuntimeError("回滚包目标已存在；未执行替换")
            shutil.copy2(FINAL_ZIP, previous_backup)
            if sha256(previous_backup) != sha256(FINAL_ZIP):
                raise RuntimeError("旧固定审阅包的回滚副本校验失败；未执行替换")
        os.replace(candidate, FINAL_ZIP)

    final_verification = {
        "final_zip": str(FINAL_ZIP),
        "final_sha256": sha256(FINAL_ZIP),
        "final_bytes": FINAL_ZIP.stat().st_size,
        "candidate_verification": verification,
        "previous_fixed_package_backup": str(previous_backup) if previous_backup else None,
    }
    print(json.dumps(final_verification, ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main()

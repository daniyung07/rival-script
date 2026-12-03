#!/usr/bin/env python3
"""Bundle Rival Script into a 100% self-contained single-file Chrome-ready HTML."""

from pathlib import Path

ROOT = Path(__file__).resolve().parent
JS_ORDER = [
    "js/vendor/three.min.js",
    "js/constants.js",
    "js/audio.js",
    "js/ai.js",
    "js/telemetry.js",
    "js/engine.js",
    "js/renderer.js",
    "js/main.js",
]

def build() -> str:
    html = (ROOT / "index.html").read_text(encoding="utf-8")
    css = (ROOT / "styles.css").read_text(encoding="utf-8")

    # Inline CSS cleanly
    html = html.replace(
        '<link rel="stylesheet" href="styles.css" />',
        f"<style>\n{css}\n  </style>",
    )

    # Concatenate JS modules in deterministic load order
    js_chunks = []
    for rel in JS_ORDER:
        src = (ROOT / rel).read_text(encoding="utf-8").replace("</script>", "<\\/script>")
        js_chunks.append(f"// === {rel} ===\n{src}")
    combined_js = "\n\n".join(js_chunks)

    script_tags = "\n".join(f'  <script src="{rel}"></script>' for rel in JS_ORDER)
    assert script_tags in html, "Expected script tags block not found in index.html"
    html = html.replace(script_tags, f"  <script>\n{combined_js}\n  </script>")

    out_path = ROOT / "dist" / "rival-script-standalone.html"
    out_path.parent.mkdir(parents=True, exist_ok=True)
    out_path.write_text(html, encoding="utf-8")
    print(f"Built {out_path} ({len(html):,} bytes)")
    return html

if __name__ == "__main__":
    build()

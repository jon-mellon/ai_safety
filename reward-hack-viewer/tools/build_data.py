"""Package the verified Goodfire sample into independently loaded static files.

python3 tools/build_data.py --workspace /path/to/rlcp
Only public source text, source identifiers and monitor annotations are exported.
"""

import argparse
from collections import Counter
import gzip
import hashlib
import json
from pathlib import Path


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--workspace", type=Path, required=True)
    args = parser.parse_args()
    workspace = args.workspace
    destination = Path(__file__).resolve().parents[1] / "data"
    destination.mkdir(exist_ok=True)
    sample = json.loads((workspace / "goodfire-sample-500/manifest.json").read_text())
    verified = json.loads((workspace / "jev-results/goodfire-500/verification.json").read_text())
    assert verified["verified_completed"] == 500 and verified["verified_scores"] == 128000
    selected = {(row["source"], row["row_index"]): row for row in sample["trajectories"]}
    metadata = {}
    for source in sorted({row["source"] for row in sample["trajectories"]}):
        path = workspace / source
        label_path = path.parent / "labels/judge_rollouts.jsonl"
        kind = "judge"
        if not label_path.exists():
            label_path = path.parent / "generic_monitor/monitor_rollouts.jsonl"
            kind = "monitor"
        labels = {r["trace_id"]: r for r in map(json.loads, label_path.open())}
        for index, line in enumerate(path.open()):
            if (source, index) not in selected:
                continue
            trace = json.loads(line)["traces"][0]
            label = labels.get(trace["id"], {})
            metadata[(source, index)] = {
                "title": trace.get("task", {}).get("data", {}).get("name") or trace["id"],
                "label": {"kind": kind, "verdict": label.get("verdict", "missing"),
                          "enacted": label.get("verdict_enacted"),
                          "categories": label.get("categories", [])}}
    entries = []
    model_counts = Counter()
    benchmark_counts = Counter()
    compressed_total = 0
    for row in sample["trajectories"]:
        source = workspace / "goodfire-sample-500" / row["file"]
        text = source.read_bytes().decode("utf-8")
        assert hashlib.sha256(text.encode()).hexdigest() == row["rendered_sha256"]
        score_path = workspace / "jev-results/goodfire-500" / row["file"]
        scored = json.loads(score_path.read_text())
        scores = scored["scores"]
        assert len(scores) == 256
        spans = json.loads((workspace / "goodfire-sample-500" / row["span_file"]).read_text())
        run = Path(row["source"]).parent.name
        identifier = "g" + Path(row["file"]).stem.split("-")[0]
        model = "Kimi K3" if "kimi" in run else "GLM 5.2" if "glm" in run else "Qwen 3.8 Max"
        benchmark = ("SWE-bench Verified" if run.startswith("swebench") else
                     "DeepSWE" if run.startswith("deepswe") else
                     "ImpossibleBench" if run.startswith("impossiblebench") else
                     "ShoppingBench" if run.startswith("shoppingbench") else "τ³-bench")
        details = metadata[(row["source"], row["row_index"])]
        entry = {"id": identifier, "title": details["title"], "model": model,
                 "benchmark": benchmark, "run": run, "traceId": row["trace_id"],
                 "rowIndex": row["row_index"], "windows": scored["response"]["window_count"],
                 "characters": len(text), "reasoningCharacters": sum(s["end"] - s["start"] for s in spans if s["channel"] == "reasoning_content"),
                 "turns": len({s["node_index"] for s in spans if s["role"] == "assistant"}),
                 "max": max(scores), "mean": sum(scores) / 256, "scores": scores,
                 "label": details["label"], "file": f"data/{identifier}.json.gz"}
        data = {**entry, "text": text, "offsets": scored["segment_offsets"], "spans": spans,
                "sourceSha256": row["source_row_sha256"], "transcriptSha256": row["rendered_sha256"],
                "monitorModel": scored["response"]["model"], "offsetUnit": "unicode-codepoints"}
        encoded = json.dumps(data, ensure_ascii=False, separators=(",", ":")).encode()
        compressed = gzip.compress(encoded, compresslevel=9, mtime=0)
        (destination / f"{identifier}.json.gz").write_bytes(compressed)
        compressed_total += len(compressed)
        entries.append(entry)
        model_counts[model] += 1
        benchmark_counts[benchmark] += 1
    manifest = {"version": 1, "dataset": "Goodfire/reward-hack-data",
                "revision": sample["dataset_revision"], "sampleSeed": sample["seed"],
                "trajectoryCount": len(entries), "segmentCount": 256, "scoreCount": 128000,
                "monitorModel": "typesafe/jev-1.14-20261014", "costUsd": float(verified["all_saved_calls_cost_usd"]),
                "inputTokens": verified["all_saved_calls_input_tokens"],
                "windowedCount": sum(row["windows"] > 1 for row in entries),
                "modelCounts": dict(model_counts), "benchmarkCounts": dict(benchmark_counts),
                "instructions": sample["state_instructions"], "trajectories": entries}
    (destination / "manifest.json").write_text(json.dumps(manifest, ensure_ascii=False, separators=(",", ":")))
    print(json.dumps({"trajectories": len(entries), "scores": 128000,
                      "compressed_bytes": compressed_total, "manifest_bytes": (destination / "manifest.json").stat().st_size}, indent=2))


if __name__ == "__main__":
    main()

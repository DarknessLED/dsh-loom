"""Summarise the two pipeline runs into the table used in report.md §10.

Reads the two run files written by pipeline.py (one per task/path) and prints a
markdown table plus the per-phase token split. Kept separate from make_report.py
because this compares two *pipelines*, not five single-harness runs.
"""
import io
import json
import os

RUNS = r"C:\ssfpipe\runs"
FILES = [
    ("t3_refactor", "direct", "t3_refactor-direct-pipeline.json"),
    ("t8_debug", "planned", "t8_debug-planned-pipeline.json"),
]
COST = {"input": 0.15 / 1e6, "output": 0.60 / 1e6, "cache_read": 0.003 / 1e6}


def load(name):
    with io.open(os.path.join(RUNS, name), encoding="utf-8") as fh:
        return json.load(fh)


def phase_rows(run):
    out = []
    for s in run["steps"]:
        tok = s.get("tokens") or {}
        total = tok.get("total")
        if total is None and tok:
            total = sum(v for k, v in tok.items() if k != "total")
        out.append({
            "phase": s["phase"], "arm": s["arm"], "wall": s["wall_s"],
            "ok": s.get("ok"), "verdict": s.get("verdict"),
            "tools": len(s.get("tools") or []), "requests": s.get("requests"),
            "tokens": tok, "token_total": total,
        })
    return out


def cost_of(tok):
    return sum(COST.get(k, 0.0) * (v or 0) for k, v in (tok or {}).items() if k != "total")


def main():
    print("| 任务 / 路径 | 臂 | 阶段 | 阶段 harness | 墙钟 (s) | 工具 | 模型调用 | token | 结论 |")
    print("|---|---|---|---|---|---|---|---|---|")
    summary = {}
    for task, path, fname in FILES:
        data = load(fname)
        for cell, run in data.items():
            arm_tag = "routed" if cell.startswith("routed") else "all-DSH"
            rows = phase_rows(run)
            harness_wall = sum(r["wall"] for r in rows if r["arm"] != "ssf")
            ssf_wall = sum(r["wall"] for r in rows if r["arm"] == "ssf")
            tok_total = sum(r["token_total"] or 0 for r in rows if r["arm"] != "ssf")
            for r in rows:
                if r["arm"] == "ssf":
                    continue
                print("| {} {} | {} | {} | {} | {:.1f} | {} | {} | {} | {} |".format(
                    task, path, arm_tag, r["phase"], r["arm"], r["wall"], r["tools"],
                    r["requests"] if r["requests"] is not None else "-",
                    r["token_total"] if r["token_total"] is not None else "-",
                    r["verdict"] or ("ok" if r["ok"] else "FAIL")))
            outcome = (run.get("final_state") or {}).get("outcome") or "?"
            summary[(task, path, arm_tag)] = {
                "harness_wall": round(harness_wall, 1), "ssf_wall": round(ssf_wall, 1),
                "total": round(harness_wall + ssf_wall, 1), "tokens": tok_total,
                "cost": round(sum(cost_of(r["tokens"]) for r in rows if r["arm"] != "ssf"), 4),
                "verified": outcome, "claim": run.get("verify_claim"),
                "phases": len([r for r in rows if r["arm"] != "ssf"]),
            }
    print()
    print("## 汇总")
    print("| 任务 / 路径 | 臂 | harness 阶段数 | harness 墙钟 | ssf 记账 | 合计 | token | 估算成本 | ssf 结果 |")
    print("|---|---|---|---|---|---|---|---|---|")
    for (task, path, arm_tag), v in summary.items():
        print("| {} {} | {} | {} | {:.1f}s | {:.1f}s | {:.1f}s | {} | ${:.4f} | {} |".format(
            task, path, arm_tag, v["phases"], v["harness_wall"], v["ssf_wall"],
            v["total"], v["tokens"] or "-", v["cost"], v["verified"]))
    with io.open(os.path.join(RUNS, "pipeline-summary.json"), "w", encoding="utf-8") as fh:
        json.dump({"{}/{}/{}".format(*k): v for k, v in summary.items()}, fh,
                  ensure_ascii=False, indent=2)
    print()
    print("wrote", os.path.join(RUNS, "pipeline-summary.json"))


if __name__ == "__main__":
    main()

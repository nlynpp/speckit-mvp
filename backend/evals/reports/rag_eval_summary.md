# RAG Retrieval Eval Summary

Generated from:

```powershell
docker compose exec web node evals/run-rag-eval.js --output evals/reports/rag_eval_report.json
```

Dataset:

- Questions: 80
- Indexed chunks: 183
- Indexed source dirs: `backend/src`, `frontend/public/js`
- Embedding model: `BAAI/bge-m3`
- Rerank model: `BAAI/bge-reranker-v2-m3`
- candidateK: 30
- topK: 8

Metric definition:

- A result is counted as a hit when the retrieved chunk path equals the annotated `expected.path` and its line range overlaps the annotated `start_line` to `end_line`.
- Latency here is per-question retrieval pipeline latency: query embedding, dense scoring, and optional reranking.
- This run does not include final LLM answer generation latency.

## Results

| Mode | Top-1 | HitRate@5 | HitRate@10 | MRR | Missed | Avg Latency | P50 | P95 | Max |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Dense only | 45/80 (56.25%) | 68/80 (85.00%) | 71/80 (88.75%) | 0.6828 | 9/80 | 160.97 ms | 153.80 ms | 243.39 ms | 660.75 ms |
| Dense + Reranker | 63/80 (78.75%) | 78/80 (97.50%) | 78/80 (97.50%) | 0.8650 | 2/80 | 806.43 ms | 759.53 ms | 1044.28 ms | 1405.17 ms |

## Delta

- Top-1: +18 questions
- HitRate@10: +7 questions
- MRR: +0.1822
- Avg latency: +645.45 ms
- Rerank-only latency: avg 645.45 ms, p50 604.67 ms, p95 810.15 ms
- Index embedding setup latency: 6073.49 ms

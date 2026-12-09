"""Write a small index for an integration test of the server's start (layer 2a).

Takes every row of the given printings from the real index, in index order, and writes them to
--out as card_index.faiss (their vectors) and card_metadata.parquet (their metadata), with columns
renamed or dropped as asked, so the server can be started on a metadata file of another shape. Run
per test by app/integ/harness/server.ts (``generatedIndex``) in the training environment::

    conda run -n learning python -s metadata.py --source DATA_DIR/index --out DIR \\
        --printing "m11 146" --printing "zen 21" --rename scryfall_id=id --drop artist
"""

from __future__ import annotations

import argparse
from pathlib import Path

import faiss
import numpy as np
import pyarrow.parquet as pq


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--source", type=Path, required=True, help="The real index folder")
    parser.add_argument("--out", type=Path, required=True)
    parser.add_argument("--printing", action="append", default=[], metavar='"SET NUMBER"')
    parser.add_argument("--rename", action="append", default=[], metavar="FROM=TO")
    parser.add_argument("--drop", action="append", default=[], metavar="COLUMN")
    args = parser.parse_args()

    table = pq.read_table(args.source / "card_metadata.parquet")
    ids = table.column("scryfall_id").to_pylist()
    keys = list(zip(table.column("set_code").to_pylist(), (n.lower() for n in table.column("collector_number").to_pylist())))
    wanted = {tuple(p.lower().split(" ", 1)) for p in args.printing}
    missing = wanted - set(keys)
    if missing:
        raise SystemExit(f"not in the index: {sorted(missing)}")
    keep = {ids[i] for i, key in enumerate(keys) if key in wanted}
    rows = [i for i, sid in enumerate(ids) if sid in keep]

    index = faiss.read_index(str(args.source / "card_index.faiss"))
    small = faiss.IndexFlatIP(index.d)
    small.add(np.stack([index.reconstruct(i) for i in rows]).astype("float32"))

    renames = dict(r.split("=", 1) for r in args.rename)
    picked = table.take(rows)
    picked = picked.rename_columns([renames.get(c, c) for c in picked.column_names]).drop_columns(args.drop)

    args.out.mkdir(parents=True, exist_ok=True)
    faiss.write_index(small, str(args.out / "card_index.faiss"))
    pq.write_table(picked, args.out / "card_metadata.parquet")
    print(f"{len(rows)} rows, {len(keep)} printings, columns: {', '.join(picked.column_names)}")


if __name__ == "__main__":
    main()

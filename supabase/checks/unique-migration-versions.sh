#!/usr/bin/env bash
# Supabase CLI は適用済みかどうかをファイル名先頭のタイムスタンプだけで判断する。
# 同じタイムスタンプのファイルが2つあると、片方が適用されないまま以降の db push も失敗し続けるため、適用前に止める。
set -euo pipefail

dir="${1:-supabase/migrations}"
duplicates=$(find "$dir" -maxdepth 1 -name '*.sql' -exec basename {} \; | cut -d_ -f1 | sort | uniq -d)
if [ -n "$duplicates" ]; then
  for version in $duplicates; do
    files=$(cd "$dir" && echo "$version"_*.sql)
    echo "::error::マイグレーションのタイムスタンプ $version が重複しています。未適用のファイルを新しいタイムスタンプに変えてください: $files"
  done
  exit 1
fi

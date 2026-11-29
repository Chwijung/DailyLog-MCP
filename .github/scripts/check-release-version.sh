#!/usr/bin/env bash
# package.json version이 최신 vX.Y.Z 태그보다 높은지 확인하고 GITHUB_OUTPUT에 남긴다.
#
#   check-release-version.sh            # PR 검사: 올리지 않았으면 실패
#   check-release-version.sh --publish  # 릴리스 발행: 이미 발행된 버전이면 skip=true 로 성공(재실행 대비)
set -euo pipefail
mode=${1:-check}
out=${GITHUB_OUTPUT:-/dev/null}
version=$(node -p "require('./package.json').version")
if [[ ! "$version" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]]; then
  echo "::error::package.json version($version)이 X.Y.Z 형식이 아닙니다."
  exit 1
fi
if [[ "$mode" == "--publish" ]] && git rev-parse -q --verify "refs/tags/v$version" >/dev/null; then
  echo "skip=true" >> "$out"
  echo "::notice::v$version 은 이미 발행되었습니다. 릴리스를 건너뜁니다."
  exit 0
fi
# 시험판 태그(v1.2.3-rc.1 등)는 비교에서 뺀다.
latest=$(git tag --list 'v*' | sed -nE 's/^v([0-9]+\.[0-9]+\.[0-9]+)$/\1/p' | sort -V | tail -n 1)
highest=$(printf '%s\n' "${latest:-0.0.0}" "$version" | sort -V | tail -n 1)
if [[ "$version" == "$latest" || "$highest" != "$version" ]]; then
  echo "::error::package.json version($version)을 최신 릴리스(v$latest)보다 올려 주세요."
  exit 1
fi
echo "skip=false" >> "$out"
echo "version=$version" >> "$out"
echo "OK: v$latest -> v$version"

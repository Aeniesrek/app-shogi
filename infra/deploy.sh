#!/usr/bin/env bash
# app/static/ を S3 に配置し、CloudFront のキャッシュを更新する。
#   前提：infra/ で terraform init 済み、AWS の認証情報が環境変数または AWS_PROFILE で渡されている
set -euo pipefail
export MSYS_NO_PATHCONV=1 # Git Bash が "/*" を Windows のパスに変換するのを防ぐ
cd "$(dirname "$0")"

if [ -n "$(git status --porcelain ../app/static)" ]; then
  echo "app/static に未コミットの変更があるため中止します" >&2
  exit 1
fi

BUCKET=$(terraform output -raw site_bucket)
DIST=$(terraform output -raw distribution_id)
VERSION=$(git rev-parse HEAD)
S3="s3://$BUCKET"

# Content-Type は OS の設定に左右されないよう拡張子ごとに明示する。
# no-cache：更新後に古い JavaScript が混ざらないよう、ブラウザに毎回更新の有無を確認させる。
put() { aws s3 cp ../app/static "$S3" --recursive --only-show-errors --cache-control no-cache --exclude "*" --include "$1" --content-type "$2"; }
put "*.html" "text/html; charset=utf-8"
put "*.css" "text/css; charset=utf-8"
put "*.js" "text/javascript; charset=utf-8"
put "*.wasm" "application/wasm"
put "*.svg" "image/svg+xml"
put "*.md" "text/plain; charset=utf-8"
printf '{"status":"ok","app":"shogi","version":"%s"}' "$VERSION" |
  aws s3 cp - "$S3/health" --only-show-errors --cache-control no-cache --content-type application/json

# 拡張子の対応漏れを検出する
local_count=$(git ls-files ../app/static | wc -l)
remote_count=$(aws s3 ls "$S3" --recursive | grep -vc ' health$')
if [ "$local_count" -ne "$remote_count" ]; then
  echo "ファイル数が一致しません（ローカル $local_count / S3 $remote_count）" >&2
  exit 1
fi

ID=$(aws cloudfront create-invalidation --distribution-id "$DIST" --paths "/*" --query Invalidation.Id --output text)
aws cloudfront wait invalidation-completed --distribution-id "$DIST" --id "$ID"
terraform output -raw app_url
echo

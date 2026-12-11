#!/usr/bin/env bash
set -euo pipefail

die() { printf '%s\n' "$*" >&2; exit 1; }

usage() {
  cat <<'USAGE'
Usage
  bash scripts/personal-mac-release.sh sync
  bash scripts/personal-mac-release.sh build <revision> [output-directory]
  bash scripts/personal-mac-release.sh push
USAGE
}

case "${1:-}" in
  -h|--help) usage; exit 0 ;;
  sync|build|push) action=$1; shift ;;
  *) usage >&2; exit 1 ;;
esac

cd "$(git rev-parse --show-toplevel)"
branch=$(git symbolic-ref --quiet --short HEAD) || die 'Check out a personal release branch first.'
case "$branch" in
  e/personal-build|e/personal-build-*) ;;
  *) die 'Use a branch named e/personal-build or e/personal-build-*.' ;;
esac
[ -z "$(git status --porcelain)" ] || die 'The release branch must have a clean working tree.'
source_commit=$(git rev-parse --verify HEAD)

open_release_worktree() {
  root=$PWD
  scratch=$(mktemp -d "${TMPDIR:-/tmp}/nimbalyst-personal-release.XXXXXX")
  worktree="$scratch/source"
  trap 'status=$?; if [ "$status" -ne 0 ]; then printf "Release workspace: %s\n" "$scratch" >&2; fi' EXIT
  git worktree add --detach "$worktree" "$source_commit"
  cd "$worktree"
}

close_release_worktree() {
  cd "$root"
  git worktree remove --force "$worktree"
  rmdir "$scratch"
}

case "$action" in
  sync)
    [ "$#" -eq 0 ] || die 'sync takes no arguments.'
    case "$(git remote get-url upstream)" in
      https://github.com/nimbalyst/nimbalyst.git|git@github.com:nimbalyst/nimbalyst.git) ;;
      *) die 'Set upstream to nimbalyst/nimbalyst.' ;;
    esac
    git fetch --no-tags upstream refs/heads/main:refs/remotes/upstream/main
    git merge --no-edit refs/remotes/upstream/main
    ;;
  push)
    [ "$#" -eq 0 ] || die 'push takes no arguments.'
    case "$(git remote get-url --push --all origin)" in
      https://github.com/erwamartin/nimbalyst.git|git@github.com:erwamartin/nimbalyst.git) ;;
      *) die 'Set the single origin push URL to erwamartin/nimbalyst.' ;;
    esac
    open_release_worktree
    ONNXRUNTIME_NODE_INSTALL_CUDA=skip pnpm install --frozen-lockfile
    git -c core.hooksPath=.githooks -c push.followTags=false push origin "HEAD:refs/heads/$branch"
    close_release_worktree
    ;;
  build)
    [ "$#" -ge 1 ] && [ "$#" -le 2 ] || die 'Pass a positive revision and optionally an output directory.'
    [[ "$1" =~ ^[1-9][0-9]*$ ]] || die 'The revision must be a positive integer.'
    [ "$(uname -s)/$(uname -m)" = Darwin/arm64 ] || die 'Build on an Apple Silicon Mac.'
    manifest=packages/electron/package.json
    base_version=$(git show "$source_commit:$manifest" | node -p 'JSON.parse(require("node:fs").readFileSync(0, "utf8")).version')
    [[ "$base_version" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]] || die 'The committed Electron version must be the upstream stable version.'
    version="$base_version+erwan.$1"
    output_dir=${2:-"$HOME/Downloads"}
    mkdir -p "$output_dir"
    output_dir=$(cd "$output_dir" && pwd -P)
    artifact="$output_dir/Nimbalyst-$version-macOS-arm64.dmg"
    [ ! -e "$artifact" ] || die "Disk image already exists: $artifact"

    open_release_worktree
    ONNXRUNTIME_NODE_INSTALL_CUDA=skip pnpm install --frozen-lockfile
    pnpm run build:workspace-deps
    NODE_OPTIONS=--max-old-space-size=8192 pnpm run build
    for extension in datamodellm pdf-viewer csv-spreadsheet; do
      pnpm --dir "packages/extensions/$extension" run build
    done

    node - "$manifest" "$version" <<'NODE'
const fs = require('node:fs');
const [manifest, version] = process.argv.slice(2);
const data = JSON.parse(fs.readFileSync(manifest, 'utf8'));
data.version = version;
data.build.mac.identity = null;
fs.writeFileSync(manifest, JSON.stringify(data, null, 2) + '\n');
NODE
    AUTO_BUMP_PATCH=false CSC_DISABLE=true CSC_IDENTITY_AUTO_DISCOVERY=false ONNXRUNTIME_NODE_INSTALL_CUDA=skip \
      pnpm --dir packages/electron run build:mac:local --dir
    app='packages/electron/release/mac-arm64/Nimbalyst.app'
    node - "$app/Contents/Resources/app.asar" "$version" <<'NODE'
const { extractFile } = require('@electron/asar');
const [archive, expected] = process.argv.slice(2);
const { version } = JSON.parse(extractFile(archive, 'package.json'));
if (version !== expected) throw new Error('Unexpected version in the app bundle: ' + version);
NODE
    codesign --force --deep --sign - "$app"
    codesign --verify --deep --strict "$app"

    mkdir "$scratch/image"
    ditto "$app" "$scratch/image/Nimbalyst.app"
    ln -s /Applications "$scratch/image/Applications"
    image_dir=$(mktemp -d "$output_dir/.nimbalyst-release.XXXXXX")
    hdiutil create -quiet -format UDZO -volname "Nimbalyst $version" -srcfolder "$scratch/image" "$image_dir/release.dmg"
    hdiutil verify "$image_dir/release.dmg"
    mkdir "$scratch/mount"
    hdiutil attach -readonly -nobrowse -mountpoint "$scratch/mount" "$image_dir/release.dmg"
    signature_status=0
    codesign --verify --deep --strict "$scratch/mount/Nimbalyst.app" || signature_status=$?
    hdiutil detach "$scratch/mount"
    rmdir "$scratch/mount"
    [ "$signature_status" -eq 0 ] || die 'Signature verification failed for the mounted app.'
    ln "$image_dir/release.dmg" "$artifact"
    rm "$image_dir/release.dmg"
    rmdir "$image_dir"
    rm -r "$scratch/image"
    close_release_worktree
    printf 'Built %s\n' "$artifact"
    ;;
esac

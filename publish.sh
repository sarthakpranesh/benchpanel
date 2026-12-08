#!/usr/bin/env bash
# Build BenchPanel for linux/amd64 + linux/arm64, push it to Docker Hub, then
# commit and push the version bump.
#
# The release version defaults to the next minor version and can be edited in
# the prompt. package.json and package-lock.json are the source of truth.
#
# Requires: docker + buildx, npm, gum, and a git repository with a remote.
set -euo pipefail

cd "$(dirname "${BASH_SOURCE[0]}")"

die() {
  printf 'error: %s\n' "$*" >&2
  exit 1
}

command -v docker >/dev/null 2>&1 || die "docker is not installed"
docker buildx version >/dev/null 2>&1 || die "docker buildx is not available (Docker 20.10+ required)"
command -v npm >/dev/null 2>&1 || die "npm is required to update the version"
command -v gum >/dev/null 2>&1 || die "gum is required: https://github.com/charmbracelet/gum"
git rev-parse --is-inside-work-tree >/dev/null 2>&1 || die "run this inside a git repository"
git remote | grep -q . || die "no git remote configured"
docker info >/dev/null 2>&1 || die "cannot reach the Docker daemon"

image="sarthakpranesh/benchpanel"

# Reuse the existing Docker Hub login; otherwise trigger it.
if [[ -z "$(docker info --format '{{.Username}}' 2>/dev/null)" ]]; then
  docker login
fi

current="$(npm pkg get version | tr -d '"')"
major="${current%%.*}"
minor="${current#*.}"
minor="${minor%%.*}"
default="${major}.$((minor + 1)).0"
version="$(gum input --header "Release version" --prompt "Version: " --value "$default")"
[[ -n "$version" ]] || die "a version is required"
[[ "$version" =~ ^[0-9]+\.[0-9]+\.[0-9]+(-[0-9A-Za-z.-]+)?$ ]] || die "invalid semver: $version"
[[ "$version" != "$current" ]] || die "version is unchanged ($current)"

# Refuse to overwrite a published release.
if docker buildx imagetools inspect "$image:$version" >/dev/null 2>&1; then
  die "tag $image:$version already exists"
fi

# Update package.json, then let npm sync package-lock.json from it.
npm pkg set version="$version" >/dev/null
npm install --package-lock-only --ignore-scripts --no-audit --no-fund >/dev/null

builder="benchpanel-builder"
if ! docker buildx inspect "$builder" >/dev/null 2>&1; then
  docker buildx create --name "$builder" --driver docker-container --use >/dev/null
else
  docker buildx use "$builder" >/dev/null
fi
docker buildx inspect --bootstrap >/dev/null

# Linux needs QEMU to build the other architecture. Docker Desktop ships it.
if [[ "$(uname -s)" == "Linux" ]] && { [[ ! -e /proc/sys/fs/binfmt_misc/qemu-aarch64 ]] || [[ ! -e /proc/sys/fs/binfmt_misc/qemu-x86_64 ]]; }; then
  docker run --privileged --rm tonistiigi/binfmt --install all >/dev/null
fi

tags=(--tag "$image:$version")
# Do not move latest on a pre-release tag such as 1.2.0-rc.1.
if [[ "$version" != *-* ]]; then
  tags+=(--tag "$image:latest")
fi

docker buildx build \
  --platform linux/amd64,linux/arm64 \
  "${tags[@]}" \
  --label org.opencontainers.image.title=BenchPanel \
  --label "org.opencontainers.image.description=Local LLM benchmark harness and leaderboard" \
  --label "org.opencontainers.image.version=$version" \
  --push \
  .

docker buildx imagetools inspect "$image:$version"

git commit -m "chore: ${version} published" -- package.json package-lock.json
if git rev-parse --abbrev-ref --symbolic-full-name '@{u}' >/dev/null 2>&1; then
  git push
else
  git push -u origin HEAD
fi

printf '\npublished %s:%s for linux/amd64,linux/arm64\n' "$image" "$version"

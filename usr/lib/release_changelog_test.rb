# frozen_string_literal: true

require "stringio"
require "tmpdir"
require_relative "release_changelog"

failures = 0

def assert(condition, message)
  return if condition

  warn "FAIL: #{message}"
  true
end

def silence_stderr
  previous = $stderr
  $stderr = StringIO.new
  yield
ensure
  $stderr = previous
end

Dir.mktmpdir do |dir|
  path = File.join(dir, "CHANGELOG.md")

  File.write(path, <<~MD)
    # CHANGELOG

    ## Unreleased

    - Add something

    ## 0.2.1 (2026-12-02)

    - Fix prior
  MD
  failures += 1 if assert(
    ReleaseChangelog.unreleased_items?(path),
    "detects Unreleased list items"
  )
  begin
    silence_stderr { ReleaseChangelog.require_prepared_changelog!(path: path) }
    failures += 1 if assert(false, "aborts when Unreleased items exist")
  rescue SystemExit
    # expected
  end

  File.write(path, <<~MD)
    # CHANGELOG

    ## Unreleased

    ## 0.2.1 (2026-12-02)

    - Fix prior
  MD
  failures += 1 if assert(
    !ReleaseChangelog.unreleased_items?(path),
    "empty Unreleased section is not items"
  )

  File.write(path, <<~MD)
    # CHANGELOG

    ## 0.2.2 (2026-12-11)

    - Add something

    ## 0.2.1 (2026-12-02)

    - Fix prior
  MD
  failures += 1 if assert(
    !ReleaseChangelog.unreleased_items?(path),
    "prepared changelog has no Unreleased items"
  )
  begin
    silence_stderr { ReleaseChangelog.require_prepared_changelog!(path: path) }
  rescue SystemExit
    failures += 1 if assert(false, "passes when Unreleased is gone")
  end

  File.write(path, <<~MD)
    # CHANGELOG

    ## [Unreleased]

    - Keep a Changelog form

    ## [0.2.1] - 2026-12-02
  MD
  failures += 1 if assert(
    ReleaseChangelog.unreleased_items?(path),
    "detects ## [Unreleased] items"
  )

  failures += 1 if assert(
    ReleaseChangelog.latest_version(path) == "0.2.1",
    "latest_version skips Unreleased and returns first version heading"
  )

  begin
    silence_stderr { ReleaseChangelog.require_version!("0.2.1", path: path) }
  rescue SystemExit
    failures += 1 if assert(false, "require_version! accepts dated Keep a Changelog heading")
  end

  begin
    silence_stderr { ReleaseChangelog.require_version!("9.9.9", path: path) }
    failures += 1 if assert(false, "require_version! aborts for missing version")
  rescue SystemExit
    # expected
  end
end

if failures.positive?
  warn "#{failures} assertion(s) failed"
  exit 1
end

puts "release_changelog_test: ok"

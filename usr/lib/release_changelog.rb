# frozen_string_literal: true

# Changelog gates for usr/bin/release.
module ReleaseChangelog
  VERSION_HEADING = /^\#\#\s+\[?(\d+\.\d+\.\d+(?:[.-][0-9A-Za-z.-]+)?)\]?\b/
  RED = "\033[1;31m"
  NC = "\033[0m"

  module_function

  def heading_rest(line)
    line[/\A\#\#[ \t]+(.*)/, 1]
  end

  def unreleased_heading?(rest)
    stripped = rest.strip
    stripped.match?(/\AUnreleased\z/i) || stripped.match?(/\A\[Unreleased\]\z/i)
  end

  def list_item?(line)
    line.match?(/\A[[:space:]]*[-*+][[:space:]]+\S/)
  end

  def unreleased_items?(path)
    in_unreleased = false
    File.foreach(path) do |line|
      rest = heading_rest(line)
      if rest
        in_unreleased = unreleased_heading?(rest)
        next
      end
      next unless in_unreleased
      return true if list_item?(line)
    end
    false
  end

  def require_prepared_changelog!(path:)
    return unless unreleased_items?(path)

    abort "#{RED}release requires #{path} with no Unreleased items; " \
          "prepare the release first (move Unreleased bullets under ## X.Y.Z)#{NC}"
  end

  def latest_version(path)
    File.foreach(path) do |line|
      match = line.match(VERSION_HEADING)
      return match[1] if match
    end
    nil
  end

  def line_has_version?(line, version)
    return false if line.match?(/Unreleased/i)

    rest = heading_rest(line)
    return false unless rest

    rest = rest.strip
    if rest.start_with?("[")
      rest[/\A\[([^\]]+)\]/, 1] == version
    else
      rest == version || rest.start_with?("#{version} ", "#{version}(")
    end
  end

  def require_version!(version, path:)
    unless File.file?(path)
      abort "#{RED}release requires #{path} with a ## #{version} heading#{NC}"
    end
    ok = File.foreach(path).any? { |line| line_has_version?(line, version) }
    return if ok

    abort "#{RED}release requires #{path} to include a version heading for #{version} " \
          "(e.g. ## #{version} or ## [#{version}])#{NC}"
  end
end

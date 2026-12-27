#!/usr/bin/env ruby
# frozen_string_literal: true

# Validates _data/conferences.yml against the schema documented in
# _data/SCHEMA.md. Run locally with `bundle exec ruby scripts/validate.rb`;
# CI runs it on every pull request (.github/workflows/validate.yml).
#
# Exit status: 0 = valid (warnings allowed), 1 = errors.

require "yaml"
require "time"
require_relative "../_plugins/mpc_data"

root = File.expand_path("..", __dir__)
data_path = File.join(root, "_data", "conferences.yml")
filters_path = File.join(root, "_data", "filters.yml")
gha = ENV["GITHUB_ACTIONS"] == "true"

raw = File.read(data_path)
begin
  entries = YAML.safe_load(raw, permitted_classes: [], aliases: false)
rescue Psych::Exception => e
  warn "YAML parse error: #{e.message}"
  exit 1
end
filters = YAML.safe_load(File.read(filters_path))

unless entries.is_a?(Array)
  warn "conferences.yml must be a list of entries"
  exit 1
end

# Line number of each entry, for annotations.
lines = []
raw.each_line.with_index(1) { |l, i| lines << i if l.start_with?("- name:") }

errors = []
warnings = []

# Type checks YAML would otherwise coerce silently (e.g. unquoted dates).
entries.each_with_index do |e, i|
  label = "#{e['name']} #{e['year']}"
  unless e.is_a?(Hash)
    errors << [i, "entry ##{i + 1} is not a mapping"]
    next
  end
  %w[deadline abstract extended_from notification early_reject start end].each do |k|
    vals = Array(e[k]).flatten
    vals.each do |v|
      errors << [i, "#{label}: #{k} value #{v.inspect} must be a quoted string"] unless v.nil? || v.is_a?(String)
    end
  end
  Array(e["rebuttal"]).flatten.each do |v|
    errors << [i, "#{label}: rebuttal value #{v.inspect} must be a quoted string"] unless v.nil? || v.is_a?(String)
  end
end

venues, errs = MPC.normalise(entries, filters)
errs.each do |msg|
  idx = entries.index { |e| msg.start_with?("#{e['name']} #{e['year']}:") }
  errors << [idx, msg]
end

# Duplicate name + year + type (tracks must use `parent` and distinct ids)
seen = {}
venues.each do |v|
  key = [v["name"].downcase, v["year"], v["type"]["tag"]]
  errors << [nil, "#{v['title']}: duplicate name/year/type (#{v['type']['name']})"] if seen[key]
  seen[key] = true
end

# Each published time, read at the offset shown next to it, must be the instant
# used for countdowns and feeds. Catches a wrong zone label.
venues.each do |v|
  v["rounds"].each do |r|
    %w[abstract paper extended_from].each do |k|
      t = r[k] or next
      sign, h, m = t["offset"].match(/\AUTC([+−])(\d+)(?::(\d+))?\z/)&.captures
      shown = sign && Time.parse("#{t['local']} UTC") - (sign == "+" ? 1 : -1) * (h.to_i * 3600 + m.to_i * 60)
      next if shown == Time.parse(t["utc"])

      idx = entries.index { |e| e["id"] == v["id"] }
      errors << [idx, "#{v['title']}: #{k} #{t['local']} #{t['zone']} (#{t['offset']}) does not match #{t['utc']}"]
    end
  end
end

# Stale entries: every round closed more than 12 months ago.
now = Time.now.utc
venues.each do |v|
  next if v["rolling"] || v["rounds"].empty?

  last = v["rounds"].map { |r| Time.parse(r["paper"]["utc"]) }.max
  if now - last > 365 * 86_400
    idx = entries.index { |e| e["id"] == v["id"] }
    warnings << [idx, "#{v['title']}: all deadlines closed over a year ago (#{last.to_date}); roll forward to the next edition or leave archived"]
  end
end

report = lambda do |level, (idx, msg)|
  line = idx ? lines[idx] : nil
  if gha
    puts "::#{level} file=_data/conferences.yml#{line ? ",line=#{line}" : ''}::#{msg}"
  else
    puts "#{level.upcase.ljust(7)} #{line ? "L#{line}: " : ''}#{msg}"
  end
end

errors.each { |e| report.call("error", e) }
warnings.each { |w| report.call("warning", w) }

rounds = venues.sum { |v| v["rounds"].size }
events = venues.sum { |v| v["milestones"].size }
puts "#{venues.size} venues · #{rounds} deadline rounds · #{events} calendar events · " \
     "#{errors.size} error(s) · #{warnings.size} warning(s)"
exit(errors.empty? ? 0 : 1)

# frozen_string_literal: true

# MPC Deadlines Hub: data normalisation shared by the Jekyll generator
# (_plugins/mpc_generator.rb) and the CI validator (scripts/validate.rb).
#
# The single source of truth is _data/conferences.yml (schema: _data/SCHEMA.md).
# Everything else (the list, venue pages, venues.json, every .ics file) is
# derived from it here, so calendar files are never maintained by hand.

require "date"
require "time"
require "tzinfo"
require "uri"

module MPC
  SITE_URL = "https://mpc-deadlines.github.io"
  UID_DOMAIN = "mpc-deadlines.github.io"

  TYPE_TAGS   = %w[CNF JRN WK PS CRS MISC].freeze
  DOMAIN_TAGS = %w[THEORY PRACT APPLIED PPML HW SOK POS IND].freeze
  CORE_TAGS   = %w[COREAS COREA COREB COREC COREN COREU COREO].freeze
  STATUS_TAGS = %w[EXP EXPCFP].freeze
  ALL_TAGS    = (TYPE_TAGS + DOMAIN_TAGS + CORE_TAGS + STATUS_TAGS).freeze

  MILESTONES = {
    "abstract"     => "Abstract deadline",
    "paper"        => "Paper deadline",
    "rebuttal"     => "Rebuttal window",
    "early_reject" => "Early reject",
    "notification" => "Notification",
    "event"        => "Event"
  }.freeze

  KNOWN_FIELDS = %w[name id description year link portal timezone rolling abstract
                    deadline extended_from rebuttal early_reject notification start
                    end date place conference parent comment tags].freeze

  DATETIME_RE = /\A\d{4}-\d{2}-\d{2} \d{2}:\d{2}\z/.freeze
  DATE_RE     = /\A\d{4}-\d{2}-\d{2}\z/.freeze
  UTC_OFFSET_RE = /\A(?:UTC|GMT)\s*([+-−])\s*(\d{1,2})(?::?(\d{2}))?\z/i.freeze

  class DataError < StandardError; end

  # ---------------------------------------------------------------- zones --

  # Resolves a `timezone` value to a lambda (y,m,d,h,mi) -> [Time(utc), label].
  # Accepts nil/"AoE" (UTC-12), "UTC+5:30" style offsets, and IANA ids
  # (including Etc/GMT±N, whose sign is inverted by POSIX convention).
  def self.zone(tz)
    tz = tz.to_s.strip
    if tz.empty? || tz.casecmp("aoe").zero?
      return { id: "AoE", label: "AoE", offset_label: "UTC−12", fixed: -12 * 3600 }
    end
    if (m = UTC_OFFSET_RE.match(tz))
      sign = m[1] == "+" ? 1 : -1
      secs = sign * (m[2].to_i * 3600 + m[3].to_i * 60)
      return { id: tz, label: offset_label(secs), offset_label: offset_label(secs), fixed: secs }
    end
    { id: tz, tz: TZInfo::Timezone.get(tz) }
  rescue TZInfo::InvalidTimezoneIdentifier
    raise DataError, "unknown timezone '#{tz}' (use AoE, UTC±H[:MM] or an IANA id such as America/Los_Angeles)"
  end

  def self.offset_label(secs)
    sign = secs.negative? ? "−" : "+"
    h, rem = secs.abs.divmod(3600)
    m = rem / 60
    m.zero? ? "UTC#{sign}#{h}" : format("UTC%s%d:%02d", sign, h, m)
  end

  # "2027-01-14 23:59" in zone -> { "utc" => iso, "local" => "...", "zone" => "AoE", ... }
  # `utc` is the published minute exactly; the client extends HH:59 deadlines
  # to HH:59:59 for the countdown (as the original site did).
  def self.instant(str, zone)
    s = str.to_s.strip
    raise DataError, "bad datetime '#{s}' (expected \"YYYY-MM-DD HH:MM\")" unless DATETIME_RE.match?(s)

    y, mo, d = s[0, 10].split("-").map(&:to_i)
    h, mi = s[11, 5].split(":").map(&:to_i)
    Date.new(y, mo, d) # raises on impossible dates
    raise DataError, "bad time '#{s}'" if h > 23 || mi > 59

    if zone[:fixed]
      utc = Time.utc(y, mo, d, h, mi) - zone[:fixed]
      abbr = zone[:label]
      offset = zone[:offset_label]
    else
      begin
        local = zone[:tz].local_time(y, mo, d, h, mi, 0) { |periods| periods.first }
      rescue TZInfo::PeriodNotFound
        raise DataError, "time '#{s}' does not exist in #{zone[:id]} (skipped by a daylight-saving change)"
      end
      utc = local.getutc # not #utc, which would turn `local` itself into UTC
      abbr = local.zone.to_s
      abbr = offset_label(local.utc_offset) if abbr.empty? || abbr.start_with?("+", "-")
      offset = offset_label(local.utc_offset)
    end
    {
      "utc" => utc.utc.iso8601,
      "local" => s,
      "date" => s[0, 10],
      "time" => s[11, 5],
      "zone" => abbr,
      "zone_id" => zone[:id],
      "offset" => offset
    }
  end

  def self.date(str, field)
    s = str.to_s.strip
    raise DataError, "#{field}: bad date '#{s}' (expected \"YYYY-MM-DD\")" unless DATE_RE.match?(s)

    Date.iso8601(s)
  rescue Date::Error
    raise DataError, "#{field}: impossible date '#{s}'"
  end

  # A milestone field may be a scalar (applies to every round) or a per-round
  # list (null allowed for rounds without that milestone).
  def self.per_round(val, rounds, field)
    return Array.new(rounds) if val.nil?

    if val.is_a?(Array) && !(field == "rebuttal" && !val.first.is_a?(Array) && !val.first.nil?)
      raise DataError, "#{field}: #{val.size} values for #{rounds} rounds" if val.size != rounds

      val
    else
      Array.new(rounds, val)
    end
  end

  # -------------------------------------------------------------- display --

  MON = %w[Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec].freeze

  def self.fmt_day(d, year: true)
    year ? "#{d.day} #{MON[d.month - 1]} #{d.year}" : "#{d.day} #{MON[d.month - 1]}"
  end

  def self.fmt_range(a, b)
    return fmt_day(a) if a == b
    return "#{a.day}–#{b.day} #{MON[a.month - 1]} #{a.year}" if a.month == b.month && a.year == b.year
    return "#{fmt_day(a, year: false)} – #{fmt_day(b)}" if a.year == b.year

    "#{fmt_day(a)} – #{fmt_day(b)}"
  end

  def self.slug(str)
    str.to_s.downcase.gsub("&", "").gsub("@", "-at-").gsub("+", "-").gsub(/[^a-z0-9]+/, "-").gsub(/\A-|-\z/, "")
  end

  def self.map_url(place)
    "https://www.google.com/maps/search/?api=1&query=#{URI.encode_www_form_component(place)}"
  end

  # ------------------------------------------------------------ normalise --

  # Returns [venues, errors]. venues: array of string-keyed hashes ready for
  # Liquid and JSON. errors: array of "id: message" strings (validation).
  def self.normalise(entries, filters)
    errors = []
    lookup = build_lookup(filters)
    venues = []
    (entries || []).each_with_index do |e, idx|
      label = "#{e['name'] || "entry ##{idx + 1}"} #{e['year']}".strip
      begin
        venues << venue(e, lookup)
      rescue DataError => ex
        errors << "#{label}: #{ex.message}"
      end
    end
    link_related!(venues, errors)
    [venues, errors]
  end

  def self.build_lookup(filters)
    out = {}
    { "filter1" => "domain", "filter2" => "type", "filter3" => "core", "filter4" => "status" }.each do |key, group|
      (filters[key] || []).each do |f|
        out[f["tag"]] = { "tag" => f["tag"], "name" => f["name"], "slug" => f["slug"] || slug(f["name"]),
                          "short" => f["short"] || f["name"], "group" => group }
      end
    end
    out
  end

  def self.venue(e, lookup)
    %w[name id year link tags].each { |k| raise DataError, "missing required field '#{k}'" if e[k].nil? || e[k].to_s.strip.empty? }
    unknown = e.keys - KNOWN_FIELDS
    raise DataError, "unknown field(s): #{unknown.join(', ')}" unless unknown.empty?

    id = e["id"].to_s
    raise DataError, "id '#{id}' must be lowercase-kebab-case" unless id.match?(/\A[a-z0-9]+(?:-[a-z0-9]+)*\z/)

    year = Integer(e["year"]) rescue raise(DataError, "year must be an integer")
    tags = Array(e["tags"]).map(&:to_s)
    bad = tags - ALL_TAGS
    raise DataError, "unknown tag(s): #{bad.join(', ')}" unless bad.empty?

    types = tags & TYPE_TAGS
    raise DataError, "exactly one publication type tag required (#{TYPE_TAGS.join('/')}), got #{types.inspect}" unless types.size == 1

    cores = tags & CORE_TAGS
    raise DataError, "at most one CORE tag allowed, got #{cores.inspect}" if cores.size > 1
    raise DataError, "conferences (CNF) need a CORE tag (#{CORE_TAGS.join('/')})" if types == ["CNF"] && cores.empty?

    domains = tags & DOMAIN_TAGS
    if domains.empty? && %w[CNF JRN WK PS].include?(types.first)
      raise DataError, "at least one research domain tag required for #{types.first}"
    end

    rolling = e["rolling"] == true
    zone = zone(e["timezone"])

    raw_dl = e["deadline"]
    raw_dl = [] if raw_dl.nil?
    raw_dl = [raw_dl] unless raw_dl.is_a?(Array) # unquoted YAML dates arrive as Date/Time
    raise DataError, "deadline required unless rolling: true" if raw_dl.empty? && !rolling
    raise DataError, "rolling venues must not list deadlines" if rolling && !raw_dl.empty?

    rounds_n = raw_dl.size
    ab   = per_round(e["abstract"], rounds_n, "abstract")
    ext  = per_round(e["extended_from"], rounds_n, "extended_from")
    reb  = per_round(e["rebuttal"], rounds_n, "rebuttal")
    er   = per_round(e["early_reject"], rounds_n, "early_reject")
    nt   = per_round(e["notification"], rounds_n, "notification")

    rounds = raw_dl.each_with_index.map do |d, i|
      paper = instant(d, zone)
      r = { "n" => i + 1, "paper" => paper }
      if ab[i]
        r["abstract"] = instant(ab[i], zone)
        if r["abstract"]["utc"] > paper["utc"]
          raise DataError, "round #{i + 1}: abstract (#{ab[i]}) is after the paper deadline (#{d})"
        end
        gap = (Time.parse(paper["utc"]) - Time.parse(r["abstract"]["utc"])) / 86_400
        raise DataError, "round #{i + 1}: abstract is #{gap.round} days before the paper deadline (max 60)" if gap > 60
      end
      if ext[i]
        r["extended_from"] = instant(ext[i], zone)
        raise DataError, "round #{i + 1}: extended_from must be before the deadline" if r["extended_from"]["utc"] >= paper["utc"]
      end
      paper_day = Date.iso8601(d[0, 10])
      if reb[i]
        pair = reb[i]
        raise DataError, "round #{i + 1}: rebuttal must be [start, end]" unless pair.is_a?(Array) && pair.size == 2

        s = date(pair[0], "rebuttal"); en = date(pair[1], "rebuttal")
        raise DataError, "round #{i + 1}: rebuttal ends before it starts" if en < s
        raise DataError, "round #{i + 1}: rebuttal starts before the paper deadline" if s < paper_day

        r["rebuttal"] = { "start" => s.iso8601, "end" => en.iso8601, "label" => fmt_range(s, en) }
      end
      { "early_reject" => er[i], "notification" => nt[i] }.each do |k, v|
        next unless v

        dd = date(v, k)
        raise DataError, "round #{i + 1}: #{k} (#{dd}) is before the paper deadline (#{paper_day})" if dd < paper_day

        r[k] = { "date" => dd.iso8601, "label" => fmt_day(dd) }
      end
      if r["early_reject"] && r["notification"] && r["early_reject"]["date"] > r["notification"]["date"]
        raise DataError, "round #{i + 1}: early reject after notification"
      end
      if r["rebuttal"] && r["notification"] && r["rebuttal"]["start"] > r["notification"]["date"]
        raise DataError, "round #{i + 1}: rebuttal starts after notification"
      end
      r
    end

    rounds.each_cons(2) do |a, b|
      raise DataError, "rounds must be in chronological order" if a["paper"]["utc"] >= b["paper"]["utc"]
    end

    event = nil
    if e["start"]
      s = date(e["start"], "start")
      en = e["end"] ? date(e["end"], "end") : s
      raise DataError, "event end before start" if en < s
      raise DataError, "event start year #{s.year} does not match year #{year}" if s.year != year

      last = rounds.map { |r| r["notification"]&.dig("date") || r["paper"]["date"] }.max
      raise DataError, "event (#{s}) starts before the last deadline/notification (#{last})" if last && s.iso8601 < last

      event = { "start" => s.iso8601, "end" => en.iso8601, "label" => fmt_range(s, en) }
    elsif e["end"]
      raise DataError, "end given without start"
    end
    event_text = event ? event["label"] : (e["date"] ? e["date"].to_s : nil)

    # Stale: listed year must match the dates.
    if rounds.any?
      years = rounds.map { |r| r["paper"]["date"][0, 4].to_i }
      if years.min < year - 2 || years.max > year
        raise DataError, "stale entry: year #{year} but deadlines in #{years.uniq.join(', ')}"
      end
    end

    type = lookup[types.first] || { "tag" => types.first, "name" => types.first, "slug" => slug(types.first) }
    core = cores.first ? lookup[cores.first] : nil
    status = (tags & STATUS_TAGS).first
    title = "#{e['name']} #{year}"

    v = {
      "id" => id,
      "name" => e["name"].to_s,
      "year" => year,
      "title" => title,
      "description" => e["description"].to_s,
      "link" => e["link"].to_s,
      "portal" => e["portal"]&.to_s,
      "place" => e["place"]&.to_s,
      "map_url" => e["place"] ? map_url(e["place"].to_s) : nil,
      "conference" => e["conference"]&.to_s,
      "parent" => e["parent"]&.to_s,
      "comment" => e["comment"]&.to_s,
      "tags" => tags,
      "type" => type,
      "domains" => domains.map { |t| lookup[t] }.compact,
      "core" => core,
      "expected" => status, # nil | "EXP" | "EXPCFP"
      "rolling" => rolling,
      "tz" => { "id" => zone[:id], "label" => zone[:label] || rounds.first&.dig("paper", "zone") },
      "rounds" => rounds,
      "event" => event,
      "event_text" => event_text,
      "url" => "#{SITE_URL}/venue/#{id}/",
      "anchor" => "#{SITE_URL}/##{id}"
    }
    v["milestones"] = milestones(v)
    v["search"] = [e["name"], year, e["description"], e["place"], e["conference"], e["comment"], id,
                   type["name"], core&.dig("name"), *domains.map { |t| lookup[t]&.dig("name") }].compact.join(" ").downcase
    v
  end

  # Resolve parent ids and workshop "conference" text to venue links.
  def self.link_related!(venues, errors)
    by_id = {}
    venues.each do |v|
      errors << "#{v['title']}: duplicate id '#{v['id']}'" if by_id.key?(v["id"])
      by_id[v["id"]] = v
    end
    venues.each do |v|
      v["children"] ||= []
      if v["parent"]
        p = by_id[v["parent"]]
        if p
          label = v["type"]["tag"] == "PS" ? "Poster track" : v["title"]
          (p["children"] ||= []) << { "id" => v["id"], "title" => v["title"], "label" => label }
          v["parent_title"] = p["title"]
          v["parent_label"] = v["type"]["tag"] == "PS" ? "Poster track of" : "Track of"
        else
          errors << "#{v['title']}: parent '#{v['parent']}' does not exist"
        end
      end
      next unless v["conference"]

      key = slug(v["conference"].sub(/\s+\d{4}\z/, ""))
      host = venues.find do |o|
        o != v && o["type"]["tag"] == "CNF" && (slug(o["name"]) == key || slug(o["name"]).end_with?("-#{key}") ||
          slug(o["name"]).sub(/^(acm|ieee|iacr)-/, "") == key.sub(/^(acm|ieee|iacr)-/, "")) && (o["year"] - v["year"]).abs <= 1
      end
      v["conference_id"] = host["id"] if host
    end
  end

  # ----------------------------------------------------------- milestones --

  def self.desc_lines(v, extra)
    lines = [extra]
    lines << v["description"] unless v["description"].empty?
    lines << "Event: #{v['event_text']}#{v['place'] ? " · #{v['place']}" : ''}" if v["event_text"]
    lines << "Status: expected (CFP not yet published)" if v["expected"]
    lines << "CFP: #{v['link']}"
    lines << "Details: #{v['url']}"
    lines.join("\n")
  end

  # Flat list of calendar-ready events for one venue. Timed milestones carry
  # UTC instants; date milestones carry an inclusive start and an end date.
  def self.milestones(v)
    out = []
    multi = v["rounds"].size > 1
    v["rounds"].each do |r|
      sfx = multi ? " (round #{r['n']}/#{v['rounds'].size})" : ""
      rid = multi ? "-r#{r['n']}" : ""
      { "abstract" => r["abstract"], "paper" => r["paper"] }.each do |kind, t|
        next unless t

        what = kind == "paper" ? "Paper submission deadline" : "Abstract registration deadline"
        out << {
          "kind" => kind, "round" => r["n"],
          "uid" => "#{v['id']}-#{kind}#{rid}@#{UID_DOMAIN}",
          "summary" => "#{v['title']} · #{MILESTONES[kind]}#{sfx}",
          "utc" => t["utc"],
          "description" => desc_lines(v, "#{what}: #{t['local']} #{t['zone']} (#{t['offset']})" \
                                         "#{r['extended_from'] && kind == 'paper' ? " — extended from #{r['extended_from']['local']}" : ''}")
        }
      end
      if r["rebuttal"]
        out << { "kind" => "rebuttal", "round" => r["n"], "uid" => "#{v['id']}-rebuttal#{rid}@#{UID_DOMAIN}",
                 "summary" => "#{v['title']} · Rebuttal window#{sfx}", "start" => r["rebuttal"]["start"],
                 "end" => r["rebuttal"]["end"], "description" => desc_lines(v, "Rebuttal window: #{r['rebuttal']['label']}") }
      end
      %w[early_reject notification].each do |k|
        next unless r[k]

        out << { "kind" => k, "round" => r["n"], "uid" => "#{v['id']}-#{k.tr('_', '-')}#{rid}@#{UID_DOMAIN}",
                 "summary" => "#{v['title']} · #{MILESTONES[k]}#{sfx}", "start" => r[k]["date"], "end" => r[k]["date"],
                 "description" => desc_lines(v, "#{MILESTONES[k]}: #{r[k]['label']}") }
      end
    end
    if v["event"]
      out << { "kind" => "event", "round" => nil, "uid" => "#{v['id']}-event@#{UID_DOMAIN}",
               "summary" => v["title"], "start" => v["event"]["start"], "end" => v["event"]["end"],
               "location" => v["place"], "description" => desc_lines(v, v["description"].empty? ? v["title"] : "#{v['title']} (#{v['description']})") }
    end
    out
  end

  # ------------------------------------------------------------------ ics --

  def self.ics_escape(s)
    s.to_s.gsub("\\", "\\\\\\\\").gsub(";", "\\;").gsub(",", "\\,").gsub(/\r?\n/, "\\n")
  end

  # RFC 5545 §3.1: fold lines longer than 75 octets (never split a UTF-8 char).
  def self.fold(line)
    return line if line.bytesize <= 75

    out = +""
    cur = +""
    limit = 75
    line.each_char do |ch|
      if cur.bytesize + ch.bytesize > limit
        out << cur << "\r\n "
        cur = +""
        limit = 74
      end
      cur << ch
    end
    out << cur
  end

  def self.ics_utc(iso)
    Time.parse(iso).utc.strftime("%Y%m%dT%H%M%SZ")
  end

  def self.ics_date(iso)
    iso.delete("-")
  end

  # venues: list of normalised venues; kinds: milestone kinds to include.
  def self.ics(venues, name:, kinds: MILESTONES.keys, alarms: [], stamp: Time.now.utc, url: nil)
    stamp_s = stamp.strftime("%Y%m%dT%H%M%SZ")
    seq = (stamp.to_i / 60).to_s
    lines = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//MPC Deadlines Hub//mpc-deadlines.github.io//EN",
             "CALSCALE:GREGORIAN", "METHOD:PUBLISH", "X-WR-CALNAME:#{ics_escape(name)}",
             "X-WR-CALDESC:#{ics_escape("Deadlines from #{SITE_URL}")}",
             "REFRESH-INTERVAL;VALUE=DURATION:PT12H", "X-PUBLISHED-TTL:PT12H"]
    lines << "URL:#{url}" if url
    venues.each do |v|
      v["milestones"].each do |m|
        next unless kinds.include?(m["kind"])

        lines << "BEGIN:VEVENT"
        lines << "UID:#{m['uid']}"
        lines << "DTSTAMP:#{stamp_s}"
        lines << "SEQUENCE:#{seq}"
        if m["utc"]
          lines << "DTSTART:#{ics_utc(m['utc'])}"
          lines << "DTEND:#{ics_utc(m['utc'])}"
        else
          lines << "DTSTART;VALUE=DATE:#{ics_date(m['start'])}"
          lines << "DTEND;VALUE=DATE:#{ics_date((Date.iso8601(m['end']) + 1).iso8601)}"
        end
        lines << "SUMMARY:#{ics_escape(m['summary'])}"
        lines << "DESCRIPTION:#{ics_escape(m['description'])}"
        lines << "LOCATION:#{ics_escape(m['location'])}" if m["location"]
        lines << "URL:#{v['url']}"
        lines << "CATEGORIES:#{ics_escape(v['type']['name'])}"
        lines << "STATUS:#{v['expected'] ? 'TENTATIVE' : 'CONFIRMED'}"
        lines << "TRANSP:TRANSPARENT"
        if m["utc"]
          alarms.each do |a|
            lines.push("BEGIN:VALARM", "ACTION:DISPLAY", "DESCRIPTION:#{ics_escape(m['summary'])}",
                       "TRIGGER:-#{a}", "END:VALARM")
          end
        end
        lines << "END:VEVENT"
      end
    end
    lines << "END:VCALENDAR"
    lines.map { |l| fold(l) }.join("\r\n") + "\r\n"
  end
end

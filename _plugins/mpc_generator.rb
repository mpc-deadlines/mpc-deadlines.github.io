# frozen_string_literal: true

# Builds everything derived from _data/conferences.yml:
#   * site.data["venues"]          normalised venues for Liquid (index + venue pages)
#   * /data/venues.json            the same data for the client (table/timeline/export)
#   * /calendar/all.ics            full subscribable feed
#   * /calendar/{type,domain,core}/<slug>.ics   filtered feeds
#   * /calendar/venue/<id>.ics     per-venue file
#   * /venue/<id>/                 shareable page with Open Graph/Twitter meta
#
# The build fails on invalid data so a broken entry is never published silently;
# run `ruby scripts/validate.rb` for a readable report.

require "json"
require "fileutils"
require_relative "mpc_data"

module MPC
  class Generator < Jekyll::Generator
    safe true
    priority :highest

    def generate(site)
      venues, errors = MPC.normalise(site.data["conferences"], site.data["filters"] || {})
      unless errors.empty?
        errors.each { |e| Jekyll.logger.error "MPC data:", e }
        raise Jekyll::Errors::FatalException, "#{errors.size} data error(s) in _data/conferences.yml (run: ruby scripts/validate.rb)"
      end

      now = site.time.utc.iso8601
      venues.each do |v|
        v["sort_key"] = sort_key(v, now)
        idx = v["rounds"].index { |r| r["paper"]["utc"] > now }
        v["next_round"] = idx || [v["rounds"].size - 1, 0].max
      end
      venues.sort_by! { |v| v["sort_key"] }

      site.data["venues"] = venues
      site.data["venue_count"] = venues.size
      site.data["feeds"] = feeds(site, venues)

      venues.each do |v|
        page = Jekyll::PageWithoutAFile.new(site, site.source, "venue/#{v['id']}", "index.html")
        page.data.merge!(
          "layout" => "venue",
          "venue" => v,
          "title" => "#{v['title']} deadline",
          "description" => venue_description(v),
          "permalink" => "/venue/#{v['id']}/",
          "sitemap" => true
        )
        site.pages << page
      end

      site.config["mpc_outputs"] = { venues: venues, stamp: site.time.utc }
    end

    # Build-time ordering (the client re-sorts with the visitor's clock):
    # upcoming by next deadline, then rolling/expected, then archive by last deadline desc.
    def sort_key(v, now)
      upcoming = v["rounds"].flat_map { |r| [r["abstract"], r["paper"]].compact }.map { |t| t["utc"] }.select { |u| u > now }.min
      return [0, upcoming, v["title"]] if upcoming
      return [1, "", v["title"]] if v["rolling"]

      last = v["rounds"].map { |r| r["paper"]["utc"] }.max.to_s
      [2, (Time.parse(last).to_i * -1).to_s.rjust(12, "0"), v["title"]]
    end

    def venue_description(v)
      r = v["rounds"].find { |x| x["paper"] } # first round
      bits = []
      bits << v["description"] unless v["description"].empty?
      if v["rolling"]
        bits << "Rolling submissions"
      elsif r
        bits << "Paper deadline #{v['rounds'].map { |x| "#{x['paper']['local']} #{x['paper']['zone']}" }.join(', ')}"
      end
      bits << v["event_text"] if v["event_text"]
      bits << v["place"] if v["place"]
      bits.join(" · ")
    end

    def feeds(site, venues)
      groups = []
      { "type" => "Publication type", "domain" => "Research domain", "core" => "CORE rank" }.each do |group, label|
        items = (site.data.dig("filters", { "type" => "filter2", "domain" => "filter1", "core" => "filter3" }[group]) || []).map do |f|
          s = f["slug"] || MPC.slug(f["name"])
          n = venues.count { |v| match?(v, group, f["tag"]) }
          { "name" => f["name"], "slug" => s, "tag" => f["tag"], "path" => "/calendar/#{group}/#{s}.ics", "count" => n }
        end
        groups << { "group" => group, "label" => label, "items" => items }
      end
      { "all" => "/calendar/all.ics", "groups" => groups }
    end

    def self.match?(v, group, tag)
      case group
      when "type" then v["type"]["tag"] == tag
      when "domain" then v["domains"].any? { |d| d["tag"] == tag }
      when "core" then (v["core"]&.dig("tag") || "COREO") == tag
      end
    end

    def match?(v, group, tag) = self.class.match?(v, group, tag)
  end

  # Files that are not pages (.ics, .json) are written after the site is built.
  Jekyll::Hooks.register :site, :post_write do |site|
    out = site.config["mpc_outputs"]
    next unless out

    venues = out[:venues]
    stamp = out[:stamp]
    dest = site.dest
    write = lambda do |rel, content|
      path = File.join(dest, rel)
      FileUtils.mkdir_p(File.dirname(path))
      File.write(path, content)
    end

    public_venues = venues.map { |v| v.reject { |k, _| %w[sort_key].include?(k) } }
    write.call("data/venues.json", JSON.generate({ "generated" => stamp.iso8601, "venues" => public_venues }))

    write.call("calendar/all.ics", MPC.ics(venues, name: "MPC Deadlines Hub — all", stamp: stamp, url: "#{MPC::SITE_URL}/calendar/all.ics"))
    site.data["feeds"]["groups"].each do |g|
      g["items"].each do |item|
        subset = venues.select { |v| MPC::Generator.match?(v, g["group"], item["tag"]) }
        write.call(item["path"].delete_prefix("/"),
                   MPC.ics(subset, name: "MPC Deadlines — #{item['name']}", stamp: stamp, url: "#{MPC::SITE_URL}#{item['path']}"))
      end
    end
    venues.each do |v|
      write.call("calendar/venue/#{v['id']}.ics", MPC.ics([v], name: v["title"], stamp: stamp))
    end
    Jekyll.logger.info "MPC:", "#{venues.size} venues, #{venues.sum { |v| v['milestones'].size }} calendar events written"
  end
end

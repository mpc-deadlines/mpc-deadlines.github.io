# frozen_string_literal: true

# Star count for the intro's GitHub button, fetched once per build and
# written into the page as site.github_stars. The browser refreshes it from the
# API when it can; this baked value covers visitors whose shared IP has used up
# GitHub's unauthenticated quota.
#
# CI passes GITHUB_TOKEN (5000 requests/hour). Without a token, or offline, the
# lookup fails quietly and the button just says "Star".

require "json"
require "net/http"

module MPC
  class GitHubStars < Jekyll::Generator
    safe true
    priority :high

    def generate(site)
      repo = "#{site.config["github_username"]}/#{site.config["github_repo"]}"
      site.config["github_stars"] = fetch(repo)
    end

    private

    def fetch(repo)
      uri = URI("https://api.github.com/repos/#{repo}")
      req = Net::HTTP::Get.new(uri)
      req["Accept"] = "application/vnd.github+json"
      req["User-Agent"] = "mpc-deadlines-build"
      token = ENV["GITHUB_TOKEN"].to_s
      req["Authorization"] = "Bearer #{token}" unless token.empty?
      res = Net::HTTP.start(uri.host, uri.port, use_ssl: true, open_timeout: 4, read_timeout: 4) { |h| h.request(req) }
      return nil unless res.is_a?(Net::HTTPSuccess)

      n = JSON.parse(res.body)["stargazers_count"]
      n.is_a?(Integer) ? n : nil
    rescue StandardError => e
      Jekyll.logger.warn "GitHub stars:", "skipped (#{e.class})"
      nil
    end
  end
end

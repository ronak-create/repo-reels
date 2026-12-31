/** Subsets of GitHub REST API responses that the pipeline uses. */

export interface GhRepo {
  name: string;
  full_name: string;
  html_url: string;
  description: string | null;
  stargazers_count: number;
  forks_count: number;
  language: string | null;
  topics?: string[];
  homepage: string | null;
  default_branch: string;
  pushed_at: string;
  archived: boolean;
  fork: boolean;
  license: { spdx_id: string | null; name: string } | null;
  owner: { login: string; type: string };
}

export interface GhUser {
  login: string;
  name: string | null;
  avatar_url: string;
  html_url: string;
  twitter_username?: string | null;
  bio: string | null;
  blog: string | null;
  type: "User" | "Organization" | string;
}

export interface GhCommit {
  sha: string;
  commit: { committer: { date: string } | null; author: { date: string } | null };
}

export interface GhReadme {
  path: string;
  encoding: string;
  content: string;
  download_url: string;
}

export interface RepoRef {
  owner: string;
  repo: string;
}

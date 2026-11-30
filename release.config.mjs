// semantic-release configuration. Analyzes conventional commits since the last
// tag, bumps package.json, prepends release notes to CHANGELOG.md, commits both,
// and publishes the tag + GitHub release.
export default {
    branches: ["main", "master"],
    plugins: [
        "@semantic-release/commit-analyzer",
        "@semantic-release/release-notes-generator",
        [
            "@semantic-release/changelog",
            {
                changelogFile: "CHANGELOG.md"
            }
        ],
        // package.json is `private`, so only bump the version — never publish
        // this desktop app to the npm registry.
        ["@semantic-release/npm", { npmPublish: false }],
        "@semantic-release/github",
        [
            "@semantic-release/git",
            {
                assets: ["package.json", "package-lock.json", "CHANGELOG.md"],
                message:
                    "chore(release): ${nextRelease.version} [skip ci]\n\n${nextRelease.notes}"
            }
        ]
    ]
};

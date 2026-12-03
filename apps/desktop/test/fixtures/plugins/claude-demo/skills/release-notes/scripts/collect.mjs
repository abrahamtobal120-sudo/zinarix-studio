// Lists the commits since the last tag (used by the release-notes skill).
import { execSync } from 'node:child_process';

const tag = execSync('git describe --tags --abbrev=0', { encoding: 'utf8' }).trim();
process.stdout.write(execSync(`git log ${tag}..HEAD --oneline`, { encoding: 'utf8' }));

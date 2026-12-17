<a id="google-drive-灾难恢复"></a>

# Google Drive Disaster Recovery

**English** | **[简体中文](DISASTER_RECOVERY.zh-CN.md)**

<a id="目标与当前状态"></a>

## Goals and current status

> **Paused since the Cloudflare cutover (2026-12-16).** Production data now lives in Cloudflare D1, backed up nightly to the NAS ([Cloudflare backups](CLOUDFLARE.md#backups)), so the NAS database no longer changes and the DSM task `Massage Note Cloud Backup` is disabled, not deleted. Drive rotates only when a new package is published, so the three newest packages stay; `mn-recovery-20261217T032152Z-fe3d74ed.tar.gz.age` holds the final NAS state at the cutover. Re-enable the task with `node .local-ai/dsm-set-task-enabled.mjs "Massage Note Cloud Backup" true` only if production returns to the NAS. The rest of this guide describes the NAS-era process.

Backups are performed by the NAS at **America/New_York 00:00** every day, and only the most recent **3 successful recovery snapshots** are retained. After the NAS is lost, it is restored on demand on the current Mac, and the local backup service is not usually run. The recovery point is the latest successful backup, and new records of about one day may be lost at most; automatic switching or point-in-time recovery is not provided. Reason: Daily snapshots cannot save writes that have not yet been uploaded, nor can they replace an always-on standby database.

**2026-10-18 The real cloud recovery drill passed and automatic backup has been activated. ** NAS → Drive complete upload and readback, package code → ARM Mac complete recovery, login and account query, isolation write and cleanup all passed. The dedicated OAuth is the official version, and the private directory is [Massage Note Backups/production](https://drive.google.com/drive/folders/1PUMZ8jsVBRXinEhdV21qxU3CvzaELhqp); Gmail test and NAS actual failure notifications have been verified and received. NAS uses Eastern daylight-saving rules and runs at 00:00 every day. Reason: This records the original acceptance and activation; recent overnight success must be checked separately in task history and cloud files.

For complete evidence, time consumption and boundaries, see [Recovery Acceptance Record](RECOVERY_REPORT.md). The two original self-contained cloud packages were independently restored and passed, which took about 46 seconds and 49 seconds; the second time, the Drive was directly queried and the latest package was re-downloaded. During this period, the NAS is not read, and the application is not pulled from the image repository. Only the verified cloud package, the recovery code in the package, and the independent keychain private key are used.

<a id="独立目录与恢复包"></a>

## Independent catalog and recovery package

Private OAuth identity usage `jr24839652@gmail.com` private directory `Massage Note Backups/production`, fixed binding directory ID, range is `drive.file`. The first-time directory must be created by that OAuth identity; do not create a directory with the same name in advance with the chat connector, or the directory may not be visible to the private identity. See the first time setup [Tools and Google Settings](../../scripts/recovery/README.md).

Each encrypted snapshot includes:

- Full library custom-format `pg_dump`, retains owner and ACL; cluster roles, password digests and role authorizations are saved separately by `pg_dumpall --globals-only`. Reason: Only table data cannot rebuild database accounts and permissions. The existing `--no-owner/--no-acl` interface for manual dump remains unchanged.
- All public business table row numbers/ordered data summaries, database constraints, indexes, role attributes, role memberships, password summary verification and table authorization baselines of the same exported snapshot; also check business receipts, tips, gift card sales, cash handovers and salary settlement amounts by store/date/status. Isolation recovery results must be consistent with baseline. Reason: The data must be compared with the same time. The file is not empty or `pg_restore --list` cannot prove that the business data is consistent.
- References to the actual application, PostgreSQL, Redis, recovery proxy, and backup runner images. Each image is encrypted and stored in Drive separately. Backups reuse a verified archive with the same immutable Docker image ID and age recipient. The snapshot records its platform, filesystem layers, and executable configuration for cross-engine verification; the image archives are available when the NAS and image registry are down.
- Expanded production Compose, actual container configuration and environment, relevant reverse proxy rules, independent public Compose/Caddyfile/three pages describing the proxy, Drive/SMTP credentials, backup configuration and recovery code. Redis is only responsible for rate limiting and is restored to an empty library; the current application has no independent attachments to mount. Adding unknown running services or persistent mounts will cause the backup to stop, rather than silently missing it.
- Size, SHA-256, format version and database recovery verification report for all member files. Reason: A recovery package cannot be claimed to be complete when keys, configurations or images are missing.

The recovery point time records the `snapshotAt` of the database export transaction, and is saved separately from the compression package completion time. After the old cluster CHECK constraint is rebuilt, the parentheses or array conversion writing of equivalent expressions may change. Therefore, PostgreSQL is used to compare the semantics of the expression results that are only planned but not executed, and at the same time check the verification status and inherited attributes; other constraints, indexes, permissions, and data summaries continue to be compared one by one. Reason: Changes in textual writing do not equate to loss of constraints. True numerical boundaries or allowed value changes must still be discovered.

Both snapshots and offline images use age encryption, and the NAS only holds the public key. Private keys are stored in the Mac System Keychain Service `com.massagenote.recovery.age-identity`, do not upload to Drive, do not put it on NAS; restore the default to read from the keychain. Clear text only in permissions `0700` temporary directory,`0600` Process within the file and automatically clean up after normal completion. The temporary directory left behind by an unexpected power outage on the NAS must be cleared after confirming that no backup is running. Reason: Recovery cannot rely on a lost NAS, and cloud configurations and keys cannot be stored in clear text.

<a id="每晚流程"></a>

## Nightly process

1. Obtain exclusive locks and check five production services, actual images, persistent mounts, and local free space. Reason: Prevent overlapping execution and missing new persistent data.
2. Keeping the `pg_export_snapshot` transaction alive, use `pg_dump --snapshot` to export and calculate the same snapshot baseline; save the role, original deployment and related agent configuration. Reason: In-service writing should not cause misalignment of export and verification baselines.
3. Start a temporary PostgreSQL without network, host port, and independent data volume, restore the role and database, and delete the verification container and volume after checking the data, structure, and permissions. Reason: Do not test restore on production database, nor only verify compressed files.
4. Locate the offline archive for each inspected image ID and age recipient. Reuse it after checking Drive’s size and SHA-256, or save, compress, encrypt, upload, and fully read back a new archive. Recheck the deployment and image IDs before sealing the database and configuration snapshot.
5. Before committing the snapshot, check the files and referenced image archives for the three snapshots that will be retained. Upload the new snapshot, read it back in full for SHA-256 verification, then upload and read back the completion marker. If a required file is missing or corrupted, keep the previous backups.
6. Expire older committed snapshots only after the new one is verified. Remove an offline image only when no retained snapshot references it. If a snapshot’s completion marker is missing, keep image archives until its references can be resolved. Leave unrelated Drive files and the trash alone.
7. Up to three attempts; ultimately failed to send a message to the same mailbox via Gmail SMTP. The log only records security status and phases and does not print command parameters, database URLs, tokens, or vendor error text. Reason: Invalid authorization and insufficient space need to be discoverable, and the failure of the notification itself cannot be regarded as delivered.

Inspect DSM task history, `work/last-success.json`, and the corresponding Drive snapshot and completion marker. Legacy bundles use `.sha256`; new snapshots use a `.json` marker that lists the checksum, size, and offline image references. `work/last-attempt.json` records the last failed attempt and may be older than a later success; compare timestamps. Full-table checksums have a 15-minute query budget on both the source snapshot and isolated restore; other queries retain 120 seconds. A checksum timeout identifies the table. Reason: Full-row verification grows with the data, and an enabled schedule alone cannot prove that a usable recent backup exists.

The NAS must remain powered on and connected to the Internet; it cannot proactively send out failure emails when the NAS is completely disconnected or lost. Reason: This solution does not include independent external survival monitoring, and the machine offline cannot be equated to the failure of the script that can send messages.

<a id="安装到-nas"></a>

## Install to NAS

The Google public help page is provided by the independent `mn-recovery-public-info` project at `127.0.0.1:13100`; DSM forwards the original site entrance to it, only `/backup-info/` provides static content, and other paths continue to forward to the original application `3100`. Use `prepare_public_info.py` and `install-public-info.sh` respectively for generation and installation; the local health check and file readback must be checked before switching, and the public network Web/API and three pages must be checked on the command line after switching. The NAS kernel does not support CFS CPU quotas, the upper limit of container memory usage, and `--cpus` is not set. Reason: Official authorization from Google requires a publicly accessible home page, privacy and terms, and instructions page must be delivered with the complete recovery package.

Since the Cloudflare cutover the Worker serves `/backup-info/` itself, and the `mn-recovery-public-info` container was stopped on 2026-12-16 with the `mn` app. It is the NAS front door on port 13100, so a return to the NAS starts it again: `node .local-ai/dsm-mn-project.mjs start-named mn-recovery-public-info-public-info-1`.

1. Follow [Setup Instructions](../../scripts/recovery/README.md) to complete tool installation, keychain, OAuth, and Gmail configuration. Use Google Cloud's Desktop app and publish it as In production to avoid the seven-day expiration of the Test authorization; Google login must be manually performed by the user.
2. Run in the Mac project root directory:

   ```sh
   python3 scripts/recovery/prepare_install.py
   ```

   Generate `.local-ai/recovery/nas-install/`, including SHA-256 verified offline tool image, task script and restricted configuration. `--runtime-only` prepares the runner without Google/Gmail credentials in advance, but does not enable backup.
3. Place the contents of the installation directory (including the `recovery/` tool source code subdirectory) into the NAS `/volume1/docker/massage-note-recovery`. The directory is only accessible to administrators, and the configuration and credentials are `0600`. Do not copy the Mac age private key. The tool source code is read-only and covers the `/opt/recovery` of the offline runner, and the actual tools are archived together during backup; the existing application project directory is read-only mounted, and the Docker socket is only used for this backup runner to export and create isolation verification containers. Reason: Docker socket is equivalent to host management rights, the task directory must be restricted, and recovery cannot rely on subsequent code in the repository.
4. Create a user-defined script in the Task Scheduler of DSM and run it as root at `00:00` Eastern time every day (adjusted with daylight saving time). The command is:

   ```sh
   /bin/sh /volume1/docker/massage-note-recovery/nas-task.sh
   ```

   If the API returns `105`, created by the user in an authenticated DSM session, MFA is not bypassed. The task does not update the application image or production Compose.
5. For the first time acceptance, manually run `/bin/sh /volume1/docker/massage-note-recovery/nas-task.sh --verify-install` as root. You must verify that the exit code is 0, that the cloud recovery package and completion flag are present and readable, and finally perform the Mac cloud walkthrough in the next section. After email testing and cloud acceptance are completed, create an `enabled` file in the restricted directory and verify that the daily task is enabled; deleting this file can stop subsequent automatic backups. Also use `setup.py test-mail` to send an email clearly marked as a configuration test and verify receipt. Reason: Creating a scheduled task is not evidence of successful execution. SMTP acceptance does not mean that the user has received it; scheduled tasks created in advance cannot start formal backup without acceptance.

<a id="mac-按需恢复和演练"></a>

## Mac on-demand recovery and walkthrough

Use `restore --drill` to exercise one snapshot or `verify-retained` to exercise each of the three retained snapshots. The [recovery commands](../../scripts/recovery/README.md) read Drive using the Mac’s independent authorization, verify downloaded checksums and image contents, and launch each snapshot in its own new project. Legacy self-contained bundles are still supported. When loading archived images, check the platform according to content and configuration, and retain the original development image tag; Compose prohibits pulling images and only creates independent projects and volumes. Only the HTTPS proxy publishing port is `127.0.0.1:8443`. Explicitly fails when the port is occupied and does not stop other projects.

Acceptance includes full inventory, age decryption, database consistency with snapshot baselines, roles and audit permissions, x86 image boot on ARM Mac, health/ready interface, Firebase token session establishment, accounting queries, and API test writes in the isolated database. Test writing is only performed in the walkthrough; at the end, the newly added container is closed and the verification data and plaintext configuration are deleted, leaving only non-sensitive reports. Reason: Without a complete recovery walkthrough, there is no guarantee that this Mac can run the recovery product, and ordinary recovery should not automatically add a test store.

The walkthrough does not modify hosts, system certificate trusts, or public DNS, and uses loopback connections and a separate CA to authenticate HTTPS. If a complete browser login is required for real recovery, the user installs the `root.crt` of the recovery directory on Mac, and only resolves the original domain name to `127.0.0.1` on the local machine; accesses the `:8443` HTTPS entry of the original domain name. Firebase mobile login does not support `localhost`. Keeping the original authorized domain name can avoid this limitation. The public network entrance is not switched, and other devices are not connected to the local machine to restore services.

Before recovery, pause the Mac information agent, check the local sending log and the tasks to be sent in the recovery library, and then decide whether to resume it. Firebase, MiniMax, and Google accounts outside of the NAS must still be valid and accessible; the entire DSM, WeChat device login, or Messages system database will not be restored. Real verification code/SMS delivery, browser and external device effects do not belong to the default code/API acceptance conclusion. Reason: Daily database rollbacks cannot undo messages that have already been sent, nor can they replicate external vendor and hardware states.

The project code is finished according to [Development Guide](../engineering/DEVELOPMENT.md); local development services and on-demand disaster recovery instances are managed separately, and no resident standby services are installed.

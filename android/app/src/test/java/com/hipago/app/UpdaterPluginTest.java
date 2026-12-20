package com.hipago.app;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;
import static org.junit.Assert.fail;

import android.app.DownloadManager;

import java.io.ByteArrayInputStream;
import java.io.File;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;

import org.json.JSONArray;
import org.json.JSONObject;
import org.junit.Rule;
import org.junit.Test;
import org.junit.rules.TemporaryFolder;

/** Pure JVM tests for release-asset selection before DownloadManager is used. */
public class UpdaterPluginTest {
    @Rule
    public TemporaryFolder temp = new TemporaryFolder();

    @Test
    public void selectsOnlyTheExactUniversalAssetForTheReleaseVersion() throws Exception {
        JSONArray assets = new JSONArray();
        assets.put(asset(
                "attacker.apk",
                "https://github.com/VTSB/HiPaGo/releases/download/v1.2.3/attacker.apk"
        ));
        assets.put(asset(
                "HiPaGo_1.2.3_android_universal.apk",
                "https://github.com/VTSB/HiPaGo/releases/download/v1.2.3/"
                        + "HiPaGo_1.2.3_android_universal.apk"
        ));

        assertEquals(
                "https://github.com/VTSB/HiPaGo/releases/download/v1.2.3/"
                        + "HiPaGo_1.2.3_android_universal.apk",
                UpdaterPlugin.findApkAssetUrl(assets, "1.2.3")
        );
    }

    @Test
    public void returnsNullWhenTheApprovedAssetNameIsMissing() throws Exception {
        JSONArray assets = new JSONArray();
        assets.put(asset(
                "app-release.apk",
                "https://github.com/VTSB/HiPaGo/releases/download/v1.2.3/app-release.apk"
        ));

        assertNull(UpdaterPlugin.findApkAssetUrl(assets, "1.2.3"));
    }

    @Test
    public void rejectsAnApprovedNameWithAnUnapprovedUrl() throws Exception {
        JSONArray assets = new JSONArray();
        assets.put(asset(
                "HiPaGo_1.2.3_android_universal.apk",
                "https://evil.example/HiPaGo_1.2.3_android_universal.apk"
        ));

        try {
            UpdaterPlugin.findApkAssetUrl(assets, "1.2.3");
            fail("Expected invalid release asset URL");
        } catch (IllegalArgumentException expected) {
            // expected
        }
    }

    @Test
    public void staleApkDeletionFailsClosed() throws Exception {
        File stale = temp.newFile("stale.apk");
        Files.write(stale.toPath(), "old".getBytes(StandardCharsets.UTF_8));
        assertTrue(UpdaterPlugin.removeStaleApk(stale));
        assertFalse(stale.exists());

        File missing = new File(temp.getRoot(), "missing.apk");
        assertTrue(UpdaterPlugin.removeStaleApk(missing));

        File nonEmptyDirectory = temp.newFolder("blocked.apk");
        Files.write(
                new File(nonEmptyDirectory, "child").toPath(),
                "x".getBytes(StandardCharsets.UTF_8)
        );
        assertFalse(UpdaterPlugin.removeStaleApk(nonEmptyDirectory));
        assertTrue(nonEmptyDirectory.exists());
    }

    @Test
    public void readBoundedUtf8AcceptsWithinLimitAndRejectsOversizedMetadata() throws Exception {
        byte[] small = "{\"tag_name\":\"v1.0.0\"}".getBytes(StandardCharsets.UTF_8);
        assertEquals(
                "{\"tag_name\":\"v1.0.0\"}",
                UpdaterPlugin.readBoundedUtf8(new ByteArrayInputStream(small), 64)
        );

        byte[] oversized = new byte[65];
        try {
            UpdaterPlugin.readBoundedUtf8(new ByteArrayInputStream(oversized), 64);
            fail("Expected oversized metadata rejection");
        } catch (IOException expected) {
            // expected
        }
    }

    @Test
    public void terminalDownloadStatusDistinguishesInProgressFromDone() {
        assertFalse(UpdaterPlugin.isTerminalDownloadStatus(DownloadManager.STATUS_PENDING));
        assertFalse(UpdaterPlugin.isTerminalDownloadStatus(DownloadManager.STATUS_RUNNING));
        assertFalse(UpdaterPlugin.isTerminalDownloadStatus(DownloadManager.STATUS_PAUSED));

        assertTrue(UpdaterPlugin.isTerminalDownloadStatus(DownloadManager.STATUS_SUCCESSFUL));
        assertTrue(UpdaterPlugin.isTerminalDownloadStatus(DownloadManager.STATUS_FAILED));
        assertTrue(UpdaterPlugin.isTerminalDownloadStatus(-1));
    }

    @Test
    public void apkSizeCheckRejectsEmptyAndOversizedFiles() {
        assertFalse(UpdaterPlugin.isAllowedApkSize(-1L));
        assertFalse(UpdaterPlugin.isAllowedApkSize(0L));
        assertTrue(UpdaterPlugin.isAllowedApkSize(1L));
        assertTrue(UpdaterPlugin.isAllowedApkSize(UpdaterPlugin.MAX_APK_BYTES));
        assertFalse(UpdaterPlugin.isAllowedApkSize(UpdaterPlugin.MAX_APK_BYTES + 1L));
    }

    private static JSONObject asset(String name, String url) throws Exception {
        JSONObject result = new JSONObject();
        result.put("name", name);
        result.put("browser_download_url", url);
        return result;
    }
}

package org.edgeever.appstore

import android.app.Activity
import android.content.ActivityNotFoundException
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.content.pm.Signature
import android.net.Uri
import android.os.Build
import android.provider.Settings
import androidx.core.content.FileProvider
import com.google.android.play.core.appupdate.AppUpdateInfo
import com.google.android.play.core.appupdate.AppUpdateManager
import com.google.android.play.core.appupdate.AppUpdateManagerFactory
import com.google.android.play.core.appupdate.AppUpdateOptions
import com.google.android.play.core.install.InstallStateUpdatedListener
import com.google.android.play.core.install.model.AppUpdateType
import com.google.android.play.core.install.model.InstallStatus
import com.google.android.play.core.install.model.UpdateAvailability
import expo.modules.kotlin.Promise
import expo.modules.kotlin.functions.Queues
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.io.File
import java.net.HttpURLConnection
import java.net.URL
import java.security.MessageDigest

private const val GOOGLE_PLAY_PACKAGE = "com.android.vending"
private const val RESULT_DISABLED = "disabled"
private const val RESULT_NOT_INSTALLED = "not-installed"
private const val RESULT_OPENED = "opened"
private const val RESULT_UNAVAILABLE = "unavailable"
private const val APK_DOWNLOAD_URL_PREFIX = "https://github.com/demonerdpity/edgeever/releases/download/"
private const val APK_USER_AGENT = "EdgeEver-Android"
private const val APK_PROGRESS_INTERVAL_MS = 150L
private val APK_FILE_NAME_PATTERN = Regex("^edgeever-android-v\\d+\\.\\d+\\.\\d+-arm64-v8a\\.apk$")
private val SHA256_DIGEST_PATTERN = Regex("^sha256:([a-f0-9]{64})$")
private val REDIRECT_STATUS_CODES = setOf(301, 302, 303, 307, 308)

class EdgeEverAppStoreModule : Module() {
  private var updateManager: AppUpdateManager? = null
  private var updateVersionCode = 0
  private val updateListener = InstallStateUpdatedListener { state ->
    sendEvent("onGooglePlayUpdate", updateState(installStatus(state.installStatus())))
  }

  private fun manager(): AppUpdateManager {
    return updateManager ?: AppUpdateManagerFactory.create(
      requireNotNull(appContext.reactContext)
    ).also {
      it.registerListener(updateListener)
      updateManager = it
    }
  }

  private fun installStatus(status: Int): String = when (status) {
    InstallStatus.PENDING, InstallStatus.DOWNLOADING, InstallStatus.INSTALLING -> "downloading"
    InstallStatus.DOWNLOADED -> "ready"
    else -> "unavailable"
  }

  private fun updateState(status: String) = mapOf(
    "status" to status,
    "versionCode" to updateVersionCode
  )

  private fun infoStatus(info: AppUpdateInfo): String {
    updateVersionCode = info.availableVersionCode()
    val status = installStatus(info.installStatus())
    if (status != "unavailable") return status
    return if (info.updateAvailability() == UpdateAvailability.UPDATE_AVAILABLE &&
      info.isUpdateTypeAllowed(AppUpdateType.FLEXIBLE)) "available" else "unavailable"
  }

  private fun ByteArray.toHex(): String = joinToString("") { "%02x".format(it.toInt() and 0xff) }

  private fun sha256OfFile(file: File): String {
    val digest = MessageDigest.getInstance("SHA-256")
    file.inputStream().use { input ->
      val buffer = ByteArray(DEFAULT_BUFFER_SIZE)
      while (true) {
        val read = input.read(buffer)
        if (read < 0) break
        digest.update(buffer, 0, read)
      }
    }
    return digest.digest().toHex()
  }

  private fun openFollowingRedirects(url: String, maxRedirects: Int = 5): HttpURLConnection {
    var currentUrl = URL(url)
    var redirects = 0
    while (true) {
      require(currentUrl.protocol == "https") { "Unsupported URL protocol: ${currentUrl.protocol}" }
      val connection = currentUrl.openConnection() as HttpURLConnection
      connection.instanceFollowRedirects = false
      connection.connectTimeout = 15_000
      connection.readTimeout = 30_000
      connection.setRequestProperty("User-Agent", APK_USER_AGENT)
      val statusCode = connection.responseCode
      if (statusCode in REDIRECT_STATUS_CODES) {
        val location = connection.getHeaderField("Location")
        connection.disconnect()
        if (redirects >= maxRedirects || location.isNullOrBlank()) {
          throw IllegalStateException("Too many redirects")
        }
        currentUrl = URL(currentUrl, location)
        redirects += 1
        continue
      }
      return connection
    }
  }

  private fun signatureDigests(signatures: Array<Signature>?): Set<String> =
    signatures?.map { sha256Hex(it.toByteArray()) }?.toSet() ?: emptySet()

  private fun sha256Hex(bytes: ByteArray): String {
    return MessageDigest.getInstance("SHA-256").digest(bytes).toHex()
  }

  @Suppress("DEPRECATION")
  private fun getInstalledSignerDigests(pm: PackageManager, packageName: String): Set<String> {
    val signatures = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
      val info = pm.getPackageInfo(packageName, PackageManager.GET_SIGNING_CERTIFICATES)
      info.signingInfo?.apkContentsSigners
    } else {
      val info = pm.getPackageInfo(packageName, PackageManager.GET_SIGNATURES)
      info.signatures
    }
    return signatureDigests(signatures)
  }

  @Suppress("DEPRECATION")
  private fun getArchiveSignerDigests(pm: PackageManager, apkPath: String): Set<String> {
    val signatures = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
      val info = pm.getPackageArchiveInfo(apkPath, PackageManager.GET_SIGNING_CERTIFICATES)
      info?.signingInfo?.apkContentsSigners
    } else {
      val info = pm.getPackageArchiveInfo(apkPath, PackageManager.GET_SIGNATURES)
      info?.signatures
    }
    return signatureDigests(signatures)
  }

  private fun cleanupOldUpdates(updateDir: File, keepFileName: String) {
    updateDir.listFiles()?.forEach { file ->
      if (file.name != keepFileName && (file.name.endsWith(".apk") || file.name.endsWith(".part"))) {
        file.delete()
      }
    }
  }

  private fun startActivityOrReport(context: Context, intent: Intent): Map<String, String> {
    val launcher: Context = appContext.currentActivity ?: context
    if (launcher !is Activity) {
      intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
    }
    return try {
      launcher.startActivity(intent)
      emptyMap()
    } catch (e: ActivityNotFoundException) {
      mapOf("message" to (e.message ?: "No activity available"))
    } catch (e: SecurityException) {
      mapOf("message" to (e.message ?: "Activity launch is not permitted"))
    }
  }

  override fun definition() = ModuleDefinition {
    Name("EdgeEverAppStore")
    Events("onGooglePlayUpdate", "onApkUpdateProgress")

    OnDestroy {
      updateManager?.unregisterListener(updateListener)
      updateManager = null
    }

    AsyncFunction("getGooglePlayUpdate") { promise: Promise ->
      manager().appUpdateInfo
        .addOnSuccessListener { promise.resolve(updateState(infoStatus(it))) }
        .addOnFailureListener { promise.resolve(updateState("unavailable")) }
    }.runOnQueue(Queues.MAIN)

    AsyncFunction("startGooglePlayUpdate") { promise: Promise ->
      val activity = appContext.currentActivity
      if (activity == null) {
        promise.resolve("unavailable")
        return@AsyncFunction
      }
      val manager = manager()
      // Always fetch a fresh AppUpdateInfo: each instance can launch only one flow.
      manager.appUpdateInfo.addOnSuccessListener { info ->
        val status = infoStatus(info)
        if (status != "available") {
          sendEvent("onGooglePlayUpdate", updateState(status))
          promise.resolve(if (status == "unavailable") "unavailable" else "accepted")
          return@addOnSuccessListener
        }
        try {
          manager.startUpdateFlow(info, activity,
            AppUpdateOptions.newBuilder(AppUpdateType.FLEXIBLE).build())
            .addOnSuccessListener { result ->
              promise.resolve(when (result) {
                Activity.RESULT_OK -> "accepted"
                Activity.RESULT_CANCELED -> "cancelled"
                else -> "unavailable"
              })
            }
            .addOnFailureListener { promise.resolve("unavailable") }
        } catch (_: Exception) {
          promise.resolve("unavailable")
        }
      }.addOnFailureListener { promise.resolve("unavailable") }
    }.runOnQueue(Queues.MAIN)

    AsyncFunction("completeGooglePlayUpdate") { promise: Promise ->
      manager().completeUpdate()
        .addOnSuccessListener { promise.resolve(true) }
        .addOnFailureListener { promise.resolve(false) }
    }.runOnQueue(Queues.MAIN)

    AsyncFunction("openGooglePlayDetails") { applicationId: String ->
      val activity = appContext.currentActivity ?: return@AsyncFunction RESULT_UNAVAILABLE
      val detailsUri = Uri.Builder()
        .scheme("market")
        .authority("details")
        .appendQueryParameter("id", applicationId)
        .build()
      val intent = Intent(Intent.ACTION_VIEW, detailsUri).apply {
        setPackage(GOOGLE_PLAY_PACKAGE)
      }

      try {
        activity.startActivity(intent)
        RESULT_OPENED
      } catch (_: ActivityNotFoundException) {
        getGooglePlayFailureReason(activity.packageManager)
      } catch (_: SecurityException) {
        getGooglePlayFailureReason(activity.packageManager)
      }
    }

    AsyncFunction("downloadAndInstallApk") { downloadUrl: String, fileName: String, expectedDigest: String ->
      val digestMatch = SHA256_DIGEST_PATTERN.matchEntire(expectedDigest)
      val safeFileName = File(fileName).name
      if (!downloadUrl.startsWith(APK_DOWNLOAD_URL_PREFIX) ||
        !APK_FILE_NAME_PATTERN.matches(safeFileName) ||
        digestMatch == null) {
        return@AsyncFunction mapOf("status" to "invalid-request")
      }
      val expectedSha256 = digestMatch.groupValues[1]
      val context = appContext.reactContext
        ?: return@AsyncFunction mapOf("status" to "download-failed", "message" to "React context is unavailable")
      val updateDir = File(context.cacheDir, "updates").apply { mkdirs() }
      val targetFile = File(updateDir, safeFileName)
      val partFile = File(updateDir, "$safeFileName.part")
      cleanupOldUpdates(updateDir, safeFileName)

      if (targetFile.isFile && runCatching { sha256OfFile(targetFile) }.getOrNull() == expectedSha256) {
        sendEvent("onApkUpdateProgress", mapOf(
          "progress" to 100,
          "receivedBytes" to targetFile.length(),
          "totalBytes" to targetFile.length()
        ))
      } else {
        try {
          val connection = openFollowingRedirects(downloadUrl)
          try {
            if (connection.responseCode !in 200..299) {
              throw IllegalStateException("Download failed with status ${connection.responseCode}")
            }
            val declaredBytes = connection.contentLengthLong
            val totalBytes = if (declaredBytes > 0) declaredBytes else 0L
            val digest = MessageDigest.getInstance("SHA-256")
            var receivedBytes = 0L
            var lastEventAt = 0L
            var lastProgress = -1
            connection.inputStream.use { input ->
              partFile.outputStream().use { output ->
                val buffer = ByteArray(DEFAULT_BUFFER_SIZE)
                while (true) {
                  val read = input.read(buffer)
                  if (read < 0) break
                  output.write(buffer, 0, read)
                  digest.update(buffer, 0, read)
                  receivedBytes += read
                  val progress = if (totalBytes > 0) {
                    ((receivedBytes * 100) / totalBytes).toInt().coerceIn(0, 100)
                  } else 0
                  val now = System.currentTimeMillis()
                  if (now - lastEventAt >= APK_PROGRESS_INTERVAL_MS || progress - lastProgress >= 2) {
                    lastEventAt = now
                    lastProgress = progress
                    sendEvent("onApkUpdateProgress", mapOf(
                      "progress" to progress,
                      "receivedBytes" to receivedBytes,
                      "totalBytes" to totalBytes
                    ))
                  }
                }
              }
            }
            if (digest.digest().toHex() != expectedSha256) {
              partFile.delete()
              return@AsyncFunction mapOf("status" to "checksum-mismatch")
            }
            if (targetFile.exists()) targetFile.delete()
            if (!partFile.renameTo(targetFile)) {
              partFile.delete()
              return@AsyncFunction mapOf("status" to "download-failed", "message" to "Could not finalize the downloaded APK")
            }
            sendEvent("onApkUpdateProgress", mapOf(
              "progress" to 100,
              "receivedBytes" to receivedBytes,
              "totalBytes" to maxOf(totalBytes, receivedBytes)
            ))
          } finally {
            connection.disconnect()
          }
        } catch (e: Exception) {
          partFile.delete()
          return@AsyncFunction mapOf("status" to "download-failed", "message" to (e.message ?: "Download failed"))
        }
      }

      val packageManager = context.packageManager
      val installedSigners = getInstalledSignerDigests(packageManager, context.packageName)
      val archiveSigners = getArchiveSignerDigests(packageManager, targetFile.absolutePath)
      if (installedSigners.isEmpty() || archiveSigners.isEmpty() || installedSigners != archiveSigners) {
        targetFile.delete()
        return@AsyncFunction mapOf("status" to "signature-mismatch")
      }

      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && !packageManager.canRequestPackageInstalls()) {
        val settingsIntent = Intent(
          Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
          Uri.parse("package:${context.packageName}")
        ).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        val launchFailure = startActivityOrReport(context, settingsIntent)
        if (launchFailure.isNotEmpty()) {
          return@AsyncFunction mapOf("status" to "download-failed") + launchFailure
        }
        return@AsyncFunction mapOf("status" to "permission-required")
      }

      val contentUri = FileProvider.getUriForFile(
        context,
        "${context.packageName}.apkupdateprovider",
        targetFile
      )
      val installIntent = Intent(Intent.ACTION_VIEW).apply {
        setDataAndType(contentUri, "application/vnd.android.package-archive")
        addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_ACTIVITY_NEW_TASK)
      }
      val launchFailure = startActivityOrReport(context, installIntent)
      if (launchFailure.isNotEmpty()) {
        return@AsyncFunction mapOf("status" to "download-failed") + launchFailure
      }
      mapOf("status" to "launched")
    }
  }

  @Suppress("DEPRECATION")
  private fun getGooglePlayFailureReason(packageManager: PackageManager): String {
    return try {
      val applicationInfo = packageManager.getApplicationInfo(
        GOOGLE_PLAY_PACKAGE,
        PackageManager.MATCH_DISABLED_COMPONENTS
      )
      val enabledSetting = packageManager.getApplicationEnabledSetting(GOOGLE_PLAY_PACKAGE)
      val disabled = !applicationInfo.enabled || enabledSetting == PackageManager.COMPONENT_ENABLED_STATE_DISABLED ||
        enabledSetting == PackageManager.COMPONENT_ENABLED_STATE_DISABLED_USER ||
        enabledSetting == PackageManager.COMPONENT_ENABLED_STATE_DISABLED_UNTIL_USED
      if (disabled) RESULT_DISABLED else RESULT_UNAVAILABLE
    } catch (_: PackageManager.NameNotFoundException) {
      RESULT_NOT_INSTALLED
    }
  }
}

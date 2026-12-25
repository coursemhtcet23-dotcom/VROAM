package expo.modules.upiapps

import android.content.Intent
import android.content.pm.PackageManager
import android.content.pm.ResolveInfo
import android.net.Uri
import android.os.Build
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

/**
 * Lists the UPI apps installed on the phone and opens one at its home screen (VROAM-20).
 * Used after the rider copies the creator's UPI ID: they pay from inside the app they pick.
 * Opening an app's home screen sends it nothing — no UPI ID, amount or link.
 */
class UpiAppsModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("UpiApps")

    /** Installed apps that handle `upi://` links and can be opened, as { packageName, label }. */
    Function("list") {
      val context = appContext.reactContext ?: return@Function emptyList<Map<String, String>>()
      val pm = context.packageManager
      val probe = Intent(Intent.ACTION_VIEW, Uri.parse("upi://pay"))
      val handlers: List<ResolveInfo> =
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
          pm.queryIntentActivities(probe, PackageManager.ResolveInfoFlags.of(0L))
        } else {
          @Suppress("DEPRECATION")
          pm.queryIntentActivities(probe, 0)
        }
      handlers
        .map { it.activityInfo.packageName }
        .distinct()
        .filter { it != context.packageName && pm.getLaunchIntentForPackage(it) != null }
        .map { packageName ->
          val label =
            try {
              pm.getApplicationLabel(pm.getApplicationInfo(packageName, 0)).toString()
            } catch (e: PackageManager.NameNotFoundException) {
              packageName
            }
          mapOf("packageName" to packageName, "label" to label)
        }
        .sortedBy { it["label"]?.lowercase() }
    }

    /** Opens the app's home screen. False when it can't be opened (uninstalled meanwhile). */
    Function("open") { packageName: String ->
      val context = appContext.reactContext ?: return@Function false
      val launch = context.packageManager.getLaunchIntentForPackage(packageName)
        ?: return@Function false
      launch.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
      try {
        context.startActivity(launch)
        true
      } catch (e: Exception) {
        false
      }
    }
  }
}

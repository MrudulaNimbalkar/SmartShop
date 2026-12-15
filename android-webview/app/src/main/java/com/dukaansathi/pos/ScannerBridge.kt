package com.dukaansathi.pos

import android.app.Activity
import android.webkit.JavascriptInterface
import android.webkit.WebView
import com.google.mlkit.vision.barcode.common.Barcode
import com.google.mlkit.vision.codescanner.GmsBarcodeScannerOptions
import com.google.mlkit.vision.codescanner.GmsBarcodeScanning
import org.json.JSONObject

class ScannerBridge(private val activity: Activity, private val web: WebView) {

    @JavascriptInterface
    fun scan() {
        activity.runOnUiThread {
            val options = GmsBarcodeScannerOptions.Builder()
                .setBarcodeFormats(
                    Barcode.FORMAT_EAN_13, Barcode.FORMAT_EAN_8,
                    Barcode.FORMAT_UPC_A, Barcode.FORMAT_UPC_E,
                    Barcode.FORMAT_CODE_128, Barcode.FORMAT_CODE_39,
                    Barcode.FORMAT_ITF, Barcode.FORMAT_CODABAR
                )
                .enableAutoZoom()
                .build()

            GmsBarcodeScanning.getClient(activity, options)
                .startScan()
                .addOnSuccessListener { barcode ->
                    val code = barcode.rawValue ?: ""
                    if (code.isNotEmpty()) js("window.onNativeScan(${JSONObject.quote(code)})")
                }
                .addOnFailureListener { e ->
                    val msg = e.message ?: "Scanner could not start"
                    js("window.onNativeScanError(${JSONObject.quote(msg)})")
                }
            // user pressed back / cancelled: nothing to do
        }
    }

    private fun js(code: String) {
        web.post { web.evaluateJavascript(code, null) }
    }
}

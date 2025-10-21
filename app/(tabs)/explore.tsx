/* eslint-disable @typescript-eslint/no-var-requires */
import { useCallback, useRef, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  Image,
  ScrollView,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";

import { fromByteArray, toByteArray } from "base64-js";
import { Asset } from "expo-asset";
import * as FileSystem from "expo-file-system/legacy";
import * as ImagePicker from "expo-image-picker";
import * as Sharing from "expo-sharing";
import { PDFDocument, rgb, StandardFonts } from "pdf-lib";
import Signature, { SignatureViewRef } from "react-native-signature-canvas";

const pdfModule = require("../../assets/sample.pdf");
const cursiveFontModule = require("../../assets/fonts/Satisfy-Regular.ttf");

type Mode = "drawn" | "typed" | "uploaded";

export default function TabTwoScreen() {
  const [loading, setLoading] = useState(false);
  const [pdfUri, setPdfUri] = useState<string | null>(null);
  const [mode, setMode] = useState<Mode>("drawn");

  // drawn
  const signRef = useRef<SignatureViewRef>(null as any);
  const [signaturePng, setSignaturePng] = useState<string | null>(null);

  // typed
  const [typedName, setTypedName] = useState("Thu Min");

  // uploaded
  const [uploaded, setUploaded] = useState<{
    uri: string;
    mime: "image/png" | "image/jpeg";
  } | null>(null);

  const loadPdfFromAssets = useCallback(async () => {
    setLoading(true);
    try {
      const asset = Asset.fromModule(pdfModule);
      await asset.downloadAsync(); // copies into cache dir

      if (!asset.localUri) throw new Error("PDF not found in localUri");
      setPdfUri(asset.localUri);

      Alert.alert("PDF ready", "Scroll down to choose a signature mode.");
    } catch (e: any) {
      console.error(e);
      Alert.alert("Failed to load PDF", e?.message ?? String(e));
    } finally {
      setLoading(false);
    }
  }, []);

  const handleSignatureOK = useCallback((sig: string) => {
    setSignaturePng(sig);
    Alert.alert("Signature captured", "Now press 'Finalize & Share'.");
  }, []);

  const pickImage = useCallback(async () => {
    const res = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ["images"],
      quality: 1,
    });
    if (res.canceled) return;
    const asset = res.assets[0];

    const name = (asset.fileName || "").toLowerCase();
    const mt = (asset.mimeType || "").toLowerCase();

    const isJpeg =
      mt.includes("jpeg") || name.endsWith(".jpg") || name.endsWith(".jpeg");
    const isPng = mt.includes("png") || name.endsWith(".png");

    if (!isJpeg && !isPng) {
      Alert.alert("Unsupported image", "Please choose a PNG or JPG file.");
      return;
    }

    setUploaded({ uri: asset.uri, mime: isPng ? "image/png" : "image/jpeg" });
  }, []);

  const finalize = useCallback(async () => {
    if (!pdfUri) return Alert.alert("No PDF", "Load the PDF first.");
    if (mode === "drawn" && !signaturePng)
      return Alert.alert(
        "No signature",
        "Please draw your signature and Save."
      );
    if (mode === "typed" && !typedName.trim())
      return Alert.alert("Empty name", "Type a name for the typed signature.");
    if (mode === "uploaded" && !uploaded)
      return Alert.alert("No image", "Please pick a signature image.");

    setLoading(true);
    console.log("pdfUri", pdfUri);
    try {
      const pdfBase64 = await FileSystem.readAsStringAsync(pdfUri, {
        encoding: "base64",
      });
      const pdfBytes = toByteArray(pdfBase64);

      const pdfDoc = await PDFDocument.load(pdfBytes);
      const pages = pdfDoc.getPages();
      const last = pages[pages.length - 1];
      const { width, height } = last.getSize();

      const signBox = { w: 220, h: 70, x: width - 220 - 72, y: 72 };

      if (mode === "drawn" && signaturePng) {
        const base64 = signaturePng.split(",")[1] ?? "";
        const sigBytes = toByteArray(base64);
        const pngImage = await pdfDoc.embedPng(sigBytes);
        const aspect = pngImage.height / pngImage.width;
        const targetW = signBox.w;
        const targetH = targetW * aspect;

        last.drawImage(pngImage, {
          x: signBox.x,
          y: signBox.y,
          width: targetW,
          height: targetH,
        });
      }

      if (mode === "typed") {
        let font;
        try {
          const fontAsset = Asset.fromModule(cursiveFontModule);
          console.log("font asset", fontAsset);
          await fontAsset.downloadAsync();
          const fontUri = fontAsset.localUri ?? fontAsset.uri;
          if (!fontUri) throw new Error("Font not available");
          const fontB64 = await FileSystem.readAsStringAsync(fontUri, {
            encoding: "base64",
          });
          font = await pdfDoc.embedFont(toByteArray(fontB64));
        } catch {
          // Fallback to built-in Helvetica
          font = await pdfDoc.embedFont(StandardFonts.Helvetica);
        }

        const size = 36;
        last.drawText(typedName, {
          x: signBox.x,
          y: signBox.y + 20,
          size,
          font,
          color: rgb(0, 0, 0),
        });
      }

      if (mode === "uploaded" && uploaded) {
        const imgB64 = await FileSystem.readAsStringAsync(uploaded.uri, {
          encoding: "base64",
        });
        const imgBytes = toByteArray(imgB64);
        const image =
          uploaded.mime === "image/png"
            ? await pdfDoc.embedPng(imgBytes)
            : await pdfDoc.embedJpg(imgBytes);

        const aspect = image.height / image.width;
        const targetW = signBox.w;
        const targetH = targetW * aspect;

        last.drawImage(image, {
          x: signBox.x,
          y: signBox.y,
          width: targetW,
          height: targetH,
        });
      }

      // Optional metadata
      const metaY = signBox.y + signBox.h + 10;
      last.drawText(`Signed: ${new Date().toLocaleString()}`, {
        x: signBox.x,
        y: metaY,
        size: 10,
        color: rgb(0, 0, 0),
      });

      const outBytes = await pdfDoc.save();
      const outBase64 = fromByteArray(outBytes);
      const outUri = `${FileSystem.cacheDirectory!}signed-${Date.now()}.pdf`;

      await FileSystem.writeAsStringAsync(outUri, outBase64, {
        encoding: "base64",
      });

      // ✅ Share/preview the local PDF instead of opening in a web browser
      if (await Sharing.isAvailableAsync()) {
        await Sharing.shareAsync(outUri);
      } else {
        Alert.alert("PDF created", `Saved to: ${outUri}`);
      }
    } catch (e: any) {
      console.error(e);
      Alert.alert("Failed to finalize", e?.message ?? String(e));
    } finally {
      setLoading(false);
    }
  }, [pdfUri, mode, signaturePng, typedName, uploaded]);

  return (
    <SafeAreaView className="flex-1 bg-white">
      <ScrollView contentContainerStyle={{ padding: 16 }}>
        <Text className="text-2xl font-bold mb-2">
          SIGNIFY - Signature Modes (Local PDF)
        </Text>
        <Text className="text-base mb-6">
          Test drawn, typed, and uploaded signatures without any backend.
        </Text>

        <View className="mb-6">
          <TouchableOpacity
            onPress={loadPdfFromAssets}
            disabled={loading}
            style={{
              backgroundColor: "#111827",
              padding: 12,
              borderRadius: 12,
            }}
          >
            <Text
              style={{ color: "white", textAlign: "center", fontWeight: "600" }}
            >
              1. Load PDF from /assets
            </Text>
          </TouchableOpacity>
        </View>

        <View className="mb-4" style={{ flexDirection: "row", gap: 8 }}>
          {(["drawn", "typed", "uploaded"] as Mode[]).map((m) => (
            <TouchableOpacity
              key={m}
              onPress={() => setMode(m)}
              style={{
                backgroundColor: mode === m ? "#2563eb" : "#e5e7eb",
                paddingVertical: 10,
                paddingHorizontal: 12,
                borderRadius: 10,
              }}
            >
              <Text
                style={{
                  color: mode === m ? "#fff" : "#111827",
                  fontWeight: "600",
                }}
              >
                {m.toUpperCase()}
              </Text>
            </TouchableOpacity>
          ))}
        </View>

        {mode === "drawn" && (
          <View className="mb-6">
            <Text className="text-lg font-semibold mb-2">Drawn signature</Text>
            <View
              style={{
                borderWidth: 1,
                borderColor: "#e5e7eb",
                borderRadius: 12,
                overflow: "hidden",
                height: 240, // ← add a height
              }}
            >
              <Signature
                ref={signRef}
                onOK={handleSignatureOK}
                onEmpty={() =>
                  Alert.alert("No signature", "Please draw your signature.")
                }
                descriptionText="Sign here"
                clearText="Clear"
                confirmText="Save"
                style={{ flex: 1 }}
                webStyle={`
    .m-signature-pad { box-shadow:none; border:0; }
    .m-signature-pad--body { border:0; height:100%; }
    .m-signature-pad--footer { display:flex; }
    html,body { height:100%; }
  `}
              />
              <TouchableOpacity
                onPress={() => signRef.current?.readSignature()}
              >
                <Text>Save signature</Text>
              </TouchableOpacity>
            </View>
            {signaturePng && (
              <View style={{ alignItems: "center", marginTop: 12 }}>
                <Text className="mb-2">Preview</Text>
                <Image
                  source={{ uri: signaturePng }}
                  style={{ width: 240, height: 120, resizeMode: "contain" }}
                />
              </View>
            )}
          </View>
        )}

        {mode === "typed" && (
          <View className="mb-6">
            <Text className="text-lg font-semibold mb-2">Typed signature</Text>
            <TextInput
              value={typedName}
              onChangeText={setTypedName}
              placeholder="Type your signature text"
              style={{
                borderWidth: 1,
                borderColor: "#e5e7eb",
                borderRadius: 12,
                padding: 12,
              }}
            />
            <Text style={{ marginTop: 8, color: "#6b7280" }}>
              Tip: add a cursive TTF at{" "}
              <Text style={{ fontStyle: "italic" }}>
                ./assets/fonts/DancingScript-Regular.ttf
              </Text>{" "}
              for a handwritten look.
            </Text>
          </View>
        )}

        {mode === "uploaded" && (
          <View className="mb-6">
            <Text className="text-lg font-semibold mb-2">
              Uploaded signature
            </Text>
            <TouchableOpacity
              onPress={pickImage}
              style={{
                backgroundColor: "#111827",
                padding: 10,
                borderRadius: 10,
                alignSelf: "flex-start",
              }}
            >
              <Text style={{ color: "#fff", fontWeight: "600" }}>
                Pick Image
              </Text>
            </TouchableOpacity>
            {uploaded && (
              <View style={{ alignItems: "center", marginTop: 12 }}>
                <Image
                  source={{ uri: uploaded.uri }}
                  style={{ width: 240, height: 120, resizeMode: "contain" }}
                />
                <Text style={{ marginTop: 6, color: "#6b7280" }}>
                  {uploaded.mime}
                </Text>
              </View>
            )}
          </View>
        )}

        <View className="mb-10">
          <TouchableOpacity
            onPress={finalize}
            disabled={loading}
            style={{
              backgroundColor: "#059669",
              padding: 12,
              borderRadius: 12,
              opacity: loading ? 0.6 : 1,
            }}
          >
            <Text
              style={{ color: "white", textAlign: "center", fontWeight: "600" }}
            >
              3. Finalize & Share (local)
            </Text>
          </TouchableOpacity>
        </View>

        {loading && (
          <View style={{ alignItems: "center", paddingVertical: 20 }}>
            <ActivityIndicator />
            <Text style={{ marginTop: 8 }}>Processing…</Text>
          </View>
        )}

        <Text className="text-lg font-semibold mb-2">Notes</Text>
        <Text className="text-sm text-gray-600 mb-6">
          • Signature is placed at bottom-right of the last page; adjust
          x/y/size via <Text style={{ fontStyle: "italic" }}>signBox</Text>. •
          For typed styling, embed a cursive TTF from assets (fallback to
          Helvetica). • Uploaded images support PNG and JPG. Transparent PNGs
          look best.
        </Text>

        <View style={{ height: 40 }} />
      </ScrollView>
    </SafeAreaView>
  );
}

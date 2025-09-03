import { openDatabase, runSearch, type SearchRow } from "./src/db";
import { EllipsisVertical } from "lucide-react-native";
import React, { useEffect, useState } from "react";
import {
  Alert,
  FlatList,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  StatusBar as RNStatusBar,
  Text,
  TextInput,
  View,
  TouchableOpacity,
  Modal,
  Linking,
} from "react-native";
import {
  SafeAreaProvider,
  useSafeAreaInsets,
} from "react-native-safe-area-context";
import { APP_CONFIG } from "./config/app";


const typeLabel = {
  region: "Région",
  commune: "Commune",
  canton: "Canton",
  locality: "Quartier/Village",
} as const;

function TypePill({ text }: { text: string }) {
  return (
    <View
      style={{
        backgroundColor: "#eef2ff",
        borderRadius: 999,
        paddingHorizontal: 8,
        paddingVertical: 4,
      }}
    >
      <Text style={{ fontSize: 11, lineHeight: 16, color: "#3730a3" }}>
        {text + "\u200A"}
      </Text>
    </View>
  );
}

function Screen() {
  const insets = useSafeAreaInsets();
  const [q, setQ] = useState("");
  const [db, setDb] = useState<any>(null);
  const [results, setResults] = useState<SearchRow[]>([]);
  const [showMenu, setShowMenu] = useState(false);
  const [showAboutModal, setShowAboutModal] = useState(false);

  // Fonctions pour ouvrir les contacts
  const openEmail = () => {
    Linking.openURL(`mailto:${APP_CONFIG.contact.email}`);
  };

  const openPhone = () => {
    Linking.openURL(`tel:${APP_CONFIG.contact.phone}`);
  };

  const openSupport = () => {
    Linking.openURL(APP_CONFIG.contact.support);
  };

  useEffect(() => {
    openDatabase().then(setDb).catch(console.error);
  }, []);

  useEffect(() => {
    if (Platform.OS === "android") {
      RNStatusBar.setBackgroundColor("#fafafa");
      RNStatusBar.setTranslucent(false);
      RNStatusBar.setBarStyle("dark-content");
    }
  }, []);

  useEffect(() => {
    if (!db) return;
    const h = setTimeout(async () => {
      const rows = await runSearch(db, q, 50);
      setResults(rows);
    }, 150);
    return () => clearTimeout(h);
  }, [q, db]);

  return (
    <View style={{ flex: 1, backgroundColor: "#fafafa" }}>
      <View
        style={{
          paddingTop: insets.top,
          paddingHorizontal: 16,
          paddingBottom: 8,
          backgroundColor: "#fafafa",
        }}
      >
        {/* Container pour la barre de recherche et le bouton menu */}
        <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
          {/* Barre de recherche */}
          <TextInput
            placeholder="Rechercher (quartier/village, canton, commune, région)"
            value={q}
            onChangeText={setQ}
            autoCorrect={false}
            autoCapitalize="none"
            style={{
              flex: 1,
              backgroundColor: "#fff",
              borderRadius: 12,
              marginTop: 10,
              paddingHorizontal: 12,
              paddingVertical: 12,
              borderWidth: 1,
              borderColor: "#e5e7eb",
              lineHeight: 20,
            }}
            numberOfLines={1}
          />

          {/* Bouton menu trois points */}
          <View style={{ position: "relative" }}>
            <TouchableOpacity
              onPress={() => setShowMenu(!showMenu)}
              style={{
                backgroundColor: "#fff",
                borderRadius: 10,
                padding: 12,
                marginTop: 10,
                borderWidth: 1,
                borderColor: "#e5e7eb",
                justifyContent: "center",
                alignItems: "center",
              }}
            >
              <EllipsisVertical size={16} />
            </TouchableOpacity>

            {/* Menu déroulant */}
            {showMenu && (
              <View
                style={{
                  position: "absolute",
                  top: "100%",
                  right: 0,
                  marginTop: 4,
                  backgroundColor: "#fff",
                  borderRadius: 8,
                  borderWidth: 1,
                  borderColor: "#e5e7eb",
                  shadowColor: "#000",
                  shadowOffset: { width: 0, height: 1 },
                  shadowOpacity: 0.1,
                  shadowRadius: 8,
                  elevation: 0,
                  zIndex: 1000,
                  minWidth: 120,
                }}
              >
                <TouchableOpacity
                  style={{
                    paddingHorizontal: 16,
                    paddingVertical: 12,
                  }}
                  onPress={() => {
                    setShowMenu(false);
                    setShowAboutModal(true);
                  }}
                >
                  <Text
                    style={{
                      fontSize: 14,
                      color: "#374151",
                    }}
                  >
                    À Propos
                  </Text>
                </TouchableOpacity>
              </View>
            )}
          </View>
        </View>
      </View>

      <KeyboardAvoidingView
        style={{ flex: 1 }}
        behavior={Platform.OS === "ios" ? "padding" : undefined}
      >
        <FlatList
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={{ paddingBottom: 16 }}
          data={results}
          keyExtractor={(e) => e.key}
          renderItem={({ item }) => {
            const title = item.displayName || item.canonicalName;
            const subtitle =
              item.type === "locality"
                ? `Quartier/Village « ${item.canonicalName} » — dans le canton « ${item.canton ?? "—"} », commune « ${item.commune ?? "—"} », région « ${item.region ?? "—"} ».`
                : item.type === "canton"
                  ? `Canton « ${item.canonicalName} » — dans la commune « ${item.commune ?? "—"} », région « ${item.region ?? "—"} ».`
                  : item.type === "commune"
                    ? `Commune « ${item.canonicalName} » — située dans la région « ${item.region ?? "—"} ».`
                    : `Région « ${item.canonicalName} ».`;

            return (
              <Pressable
                onPress={() => Alert.alert(typeLabel[item.type], subtitle)}
                style={{
                  backgroundColor: "#fff",
                  borderBottomWidth: 1,
                  borderColor: "#eee",
                  paddingHorizontal: 16,
                  paddingVertical: 12,
                }}
              >
                <View
                  style={{ flexDirection: "row", alignItems: "center", gap: 8 }}
                >
                  <Text style={{ fontWeight: "700", fontSize: 16 }}>
                    {title}
                  </Text>
                  <TypePill text={typeLabel[item.type]} />
                </View>
                <Text style={{ marginTop: 6, color: "#6b7280" }}>
                  {subtitle}
                </Text>
              </Pressable>
            );
          }}
          ListEmptyComponent={
            q ? (
              <Text
                style={{ textAlign: "center", marginTop: 40, opacity: 0.6 }}
              >
                Aucun résultat
              </Text>
            ) : null
          }
        />
      </KeyboardAvoidingView>

      {/* Modale À Propos */}
      <Modal
        visible={showAboutModal}
        transparent={true}
        animationType="fade"
        onRequestClose={() => setShowAboutModal(false)}
      >
        <TouchableOpacity
          style={{
            flex: 1,
            backgroundColor: "rgba(0, 0, 0, 0.5)",
            justifyContent: "center",
            alignItems: "center",
          }}
          activeOpacity={1}
          onPress={() => setShowAboutModal(false)}
        >
          <View
            style={{
              backgroundColor: "#fff",
              borderRadius: 12,
              margin: 20,
              padding: 5,
              width: 320,
              shadowColor: "#000",
              shadowOffset: { width: 0, height: 2 },
              shadowOpacity: 0.25,
              shadowRadius: 8,
              elevation: 10,
            }}
          >
            {/* Contenu en 2 colonnes */}
            <View
              style={{
                flexDirection: "row",
                padding: 16,
                alignItems: "center",
                gap: 12,
              }}
            >
              {/* Colonne 1: Logo */}
              <View
                style={{
                  width: 50,
                  height: 50,
                  backgroundColor: "#f3f4f6",
                  borderRadius: 8,
                  justifyContent: "center",
                  alignItems: "center",
                  borderWidth: 1,
                  borderColor: "#e5e7eb",
                  borderStyle: "dashed",
                }}
              >
                <Text
                  style={{
                    fontSize: 10,
                    color: "#9ca3af",
                    fontWeight: "500",
                  }}
                >
                  LOGO
                </Text>
              </View>

              {/* Colonne 2: Infos de contact */}
              <View style={{ flex: 1 }}>
                <Text
                  style={{
                    fontSize: 13,
                    fontWeight: "600",
                    color: "#374151",
                    marginBottom: 8,
                  }}
                >
                  Pour toute suggestion, amélioration
                </Text>

                <TouchableOpacity
                  onPress={openEmail}
                  style={{ marginBottom: 4 }}
                >
                  <Text
                    style={{
                      fontSize: 12,
                      color: "#505152",
                      marginBottom: 4,
                    }}
                  >
                    {APP_CONFIG.contact.email}
                  </Text>
                </TouchableOpacity>

                <TouchableOpacity onPress={openPhone}>
                  <Text
                    style={{
                      fontSize: 12,
                      color: "#505152",
                      marginBottom: 4,
                    }}
                  >
                    {APP_CONFIG.contact.phone}
                  </Text>
                </TouchableOpacity>

                <TouchableOpacity onPress={openSupport}>
                  <Text
                    style={{
                      fontSize: 14,
                      color: "#20C7FE",
                      textDecorationLine: "underline",
                      marginBottom: 4,
                    }}
                  >
                    ☕ Soutenir le développement
                  </Text>
                </TouchableOpacity>
              </View>
            </View>
          </View>
        </TouchableOpacity>
      </Modal>
    </View>
  );
}

export default function Root() {
  return (
    <SafeAreaProvider>
      <Screen />
    </SafeAreaProvider>
  );
}

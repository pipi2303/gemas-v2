// Read the recovery key from a trusted SSH pipe, never from command arguments.
import Foundation
import Security

func fail(_ message: String) -> Never {
    FileHandle.standardError.write(Data((message + "\n").utf8))
    exit(1)
}

guard CommandLine.arguments.count == 1, isatty(STDIN_FILENO) == 0,
      let value = readLine(), value.utf8.count == 64,
      value.allSatisfy({ $0.isHexDigit }), readLine() == nil
else { fail("Expected one Restic key on stdin") }

let key = Data(value.utf8)
let query: [String: Any] = [
    kSecClass as String: kSecClassGenericPassword,
    kSecAttrService as String: "GEMAS v2 SaaS Restic",
    kSecAttrAccount as String: "demo-gemas-v2-saas",
    kSecAttrSynchronizable as String: false
]
var item = query
item[kSecValueData as String] = key
item[kSecAttrLabel as String] = "GEMAS v2 SaaS Restic"
let result = SecItemAdd(item as CFDictionary, nil)
guard result == errSecSuccess || result == errSecDuplicateItem else {
    fail("Keychain add status \(result)")
}
var lookup = query
lookup[kSecReturnData as String] = true
var stored: CFTypeRef?
let status = SecItemCopyMatching(lookup as CFDictionary, &stored)
guard status == errSecSuccess, let saved = stored as? Data, saved == key else {
    fail("Keychain verification failed. Existing items were not overwritten.")
}
print("Recovery key verified in Keychain")

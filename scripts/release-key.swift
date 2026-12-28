// The key that signs Plyhouse's releases. It is made inside this Mac's security chip and never leaves
// it, so nobody can copy it. Each signature takes a fingerprint or the Mac's password.
//
//   release-key create <file>          makes a key and prints its public half
//   release-key sign <file> <reason>   signs what comes in and prints the signature
//
// The file only works together with the chip of this Mac.
import CryptoKit
import Foundation
import LocalAuthentication

let arguments = CommandLine.arguments
let file = URL(fileURLWithPath: arguments[2])
do {
  if arguments[1] == "create" {
    var error: Unmanaged<CFError>?
    guard
      let access = SecAccessControlCreateWithFlags(
        nil, kSecAttrAccessibleWhenUnlockedThisDeviceOnly, [.privateKeyUsage, .userPresence], &error)
    else { throw error!.takeRetainedValue() }
    let key = try SecureEnclave.P256.Signing.PrivateKey(accessControl: access)
    try key.dataRepresentation.write(to: file, options: .withoutOverwriting)
    print(key.publicKey.derRepresentation.base64EncodedString())
  } else {
    let context = LAContext()
    context.localizedReason = arguments[3]
    let key = try SecureEnclave.P256.Signing.PrivateKey(
      dataRepresentation: Data(contentsOf: file), authenticationContext: context)
    let signature = try key.signature(for: FileHandle.standardInput.readDataToEndOfFile())
    print(signature.derRepresentation.base64EncodedString())
  }
} catch {
  FileHandle.standardError.write(Data("\(error.localizedDescription)\n".utf8))
  exit(1)
}

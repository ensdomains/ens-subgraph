// Per-network ENSv2 constants that networks.json has no room for (it only
// covers data-source address/startBlock). Branches on dataSource.network().
//
// Unknown networks fail loudly because these values participate in entity-ID
// construction and contract classification; zero-value fallbacks would
// silently corrupt indexed state.
import { Address, BigInt, Bytes, dataSource, log } from "@graphprotocol/graph-ts";

export function getMigrationControllers(): Address[] {
  let network = dataSource.network();
  if (network == "mainnet") {
    return [
      Address.fromString("0x3cea18620883a69ed349b23328a3b6302598e51a"), // LockedMigrationController
      Address.fromString("0xab821ca676cf2e0790fa273526a165cfa86aeb64"), // UnlockedMigrationController
    ];
  }
  if (network == "sepolia") {
    return [
      Address.fromString("0x9d922711a70a824c56aeebf23cee08b016779d7f"), // LockedMigrationController
      Address.fromString("0x2ef97622168416501795149d14ca7c7ae9f5bd47"), // UnlockedMigrationController
    ];
  }
  log.critical(
    "getMigrationControllers: no migration controller addresses configured for network '{}'. Refusing to silently return an empty list (which would make isMigrationController() always return false) — add real addresses for this network or fix the manifest's network label.",
    [network]
  );
  return [];
}

function includes(addresses: Address[], address: Bytes): boolean {
  for (let i = 0; i < addresses.length; i++) {
    // Use .equals() for graph-ts Address comparison.
    if (addresses[i].equals(address)) {
      return true;
    }
  }
  return false;
}

export function isMigrationController(sender: Address): boolean {
  return includes(getMigrationControllers(), sender);
}

// The ENSv2 migration parks retired ENSv1 state (registry owner, BaseRegistrar
// token) in the Graveyard. A registry NewOwner/Transfer to it is the
// migration's v1 voiding step, not a real change of control. Returned as a
// list (empty for unknown networks) so callers never compare a nullable
// Address: Bytes overloads ==/!=, and a null comparison crashes the
// AssemblyScript compiler (compileBinaryOverload).
//
// Only Graveyards of the indexed deployment belong here. A name handed to the
// Graveyard of a retired testnet deployment has no ENSv2 name in this one, so
// nothing would ever replace its former holder; ENSv1 says the Graveyard holds
// it, and that is what is shown.
export function getGraveyardAddresses(): Address[] {
  let network = dataSource.network();
  if (network == "mainnet") {
    return [
      Address.fromString("0xda021a2c1c2f99574d861ef8c6fa745851beb7f6"),
    ];
  }
  if (network == "sepolia") {
    return [
      Address.fromString("0x561645a7a1a12da2224fcafbce6f53ba12aa38d6"),
    ];
  }
  return [];
}

// True for the Graveyard itself. Besides receiving migrated names, the
// Graveyard retires expired ENSv1 .eth names and their subnames through
// Graveyard.clear() (see legacyGovernance.ts).
export function isGraveyard(address: Address): boolean {
  return includes(getGraveyardAddresses(), address);
}

// GraveyardRepairer (contracts-v2 src/migration/GraveyardRepairer.sol) re-registers
// lapsed names whose v1 registry record a holder handed to the Graveyard with
// their own resolver: BaseRegistrar.register(id, repairer, ~uint64 max),
// resolver cleared, record and token handed to the Graveyard. Not deployed
// on any network yet (contracts-v2 v2.0.2); add the
// address here once it is.
export function getGraveyardRepairerAddresses(): Address[] {
  return [];
}

export function isGraveyardRepairer(address: Address): boolean {
  return includes(getGraveyardRepairerAddresses(), address);
}

// A registration of an expired ENSv1 .eth name to one of these is a
// retirement, not a new registration: the name is lapsed and available.
export function isRetirementRegistrant(address: Address): boolean {
  return isGraveyard(address) || isGraveyardRepairer(address);
}

// Sinks: the contracts ENSv1 state is handed to when it is retired or
// migrated. None of them ever controls a name, so the legacy holder fields
// (Domain.owner/registrant/wrappedOwner, Registration.registrant,
// WrappedDomain.owner) never hold one; ENSv1 events that hand a name to a
// sink only write their history rows (see legacyGovernance.ts).
export function isSink(address: Address): boolean {
  return (
    isGraveyard(address) ||
    isGraveyardRepairer(address) ||
    isMigrationController(address)
  );
}

// First block of any ENSv2 registry data source (min of the RootRegistry,
// ETHRegistry and VerifiableFactory start blocks in networks.json). No
// ENSv2NamePath can exist before it, so legacyGovernance skips its store
// lookup for the ENSv1 history before it. 0 (never skip) for other networks.
export function getEnsv2FirstBlock(): BigInt {
  let network = dataSource.network();
  if (network == "mainnet") {
    return BigInt.fromI32(26105299);
  }
  if (network == "sepolia") {
    return BigInt.fromI32(12287094);
  }
  return BigInt.zero();
}

// First block from which an ENSv1 name can select a PermissionedResolver whose
// events are indexed (ensRegistry.ts, recordResolverAttachment). Resolvers
// outlive the registries they were deployed with: on Sepolia, ENSv1 names and
// names in the current registries still use resolvers of the deployment before
// this one, so this and the PermissionedResolver start block stay at that
// deployment's while getEnsv2FirstBlock follows the registries. 0 (always
// remember) for other networks.
export function getPermissionedResolverFirstBlock(): BigInt {
  let network = dataSource.network();
  if (network == "mainnet") {
    return BigInt.fromI32(26105299);
  }
  if (network == "sepolia") {
    return BigInt.fromI32(11820291);
  }
  return BigInt.zero();
}

export function getV2GracePeriod(): BigInt {
  // GRACE_PERIOD is an ETHRegistrar *constructor argument*, not a compiled-in
  // protocol constant (contracts-v2/contracts/src/registrar/ETHRegistrar.sol)
  // — a different deployment can legitimately be constructed with a
  // different value, so this must be configured per network.
  let network = dataSource.network();
  if (network == "mainnet" || network == "sepolia") {
    // 28 days (2,419,200s) — contracts-v2/contracts/script/deploy-constants.ts
    // sets GRACE_PERIOD_V2 to this. Verified against the current Sepolia
    // deployment: ETHRegistrar (0xcb652d346b20cddeccae9083bcf4b3a0a7999e4c)
    // GRACE_PERIOD() returns 2419200, and ETHRenewerV1
    // (0x1deb5c9fbaeeaf507a812c955c62f456f439561c) returns 7776001, exactly PREMIGRATION_BONUS_PERIOD
    // (5356801) + GRACE_PERIOD_V2 (2419200).
    return BigInt.fromI32(2419200);
  }
  log.critical(
    "getV2GracePeriod: no grace period configured for network '{}'. GRACE_PERIOD is a per-deployment constructor argument — confirm the real on-chain value for this network's ETHRegistrar/ETHRenewerV1 (e.g. via GRACE_PERIOD()) before adding it here; do not assume the Sepolia value applies.",
    [network]
  );
  return BigInt.zero();
}

// The mapping runtime does not expose a data-source name through the
// `dataSource` host API, so RootRegistry/ETHRegistry can't be told apart from
// a template-discovered registry by data-source name — compare event.address
// against these instead. Values are network-specific.
export function getRootRegistryAddress(): Address {
  let network = dataSource.network();
  if (network == "mainnet") {
    return Address.fromString("0x2553c09be6447beffdb86fa622ad41fb8f77a91e");
  }
  if (network == "sepolia") {
    return Address.fromString("0x256e2630f8d137066320be9c5cd8fa9766e428f0");
  }
  log.critical(
    "getRootRegistryAddress: no RootRegistry address configured for network '{}'. Refusing to silently return the zero address (which would collapse every registry-id/kind lookup onto one bogus bucket) — add the real address for this network or fix the manifest's network label.",
    [network]
  );
  return Address.zero();
}

export function getEthRegistryAddress(): Address {
  let network = dataSource.network();
  if (network == "mainnet") {
    return Address.fromString("0xf60aba43e1f7f3dab1186ff03b561401c9df85e2");
  }
  if (network == "sepolia") {
    return Address.fromString("0x8883ad83d864b980e4e59616064435a3e4e13da0");
  }
  log.critical(
    "getEthRegistryAddress: no ETHRegistry address configured for network '{}'. Refusing to silently return the zero address (which would collapse every ENSv2Registration id onto one bogus bucket) — add the real address for this network or fix the manifest's network label.",
    [network]
  );
  return Address.zero();
}

// Implementation (not proxy) addresses behind VerifiableFactory.ProxyDeployed
// — the signal kindForAddress uses to classify a registry as USER or WRAPPER.
// Each list starts with the implementation in the network's current
// deployment records (`yarn validate` checks that one); the rest are other
// implementations live proxies run. When a new one is deployed, put it first
// and keep the old ones: proxies are not upgraded for their owners.
//
// An implementation missing here is not lost. Its proxies are recorded
// (ENSv2FactoryProxy), and a registry among them is indexed from its first
// URI, name or parent event with kind UNKNOWN (ensv2Discovery.ts).
export function getUserRegistryImplAddresses(): Address[] {
  let network = dataSource.network();
  if (network == "mainnet") {
    return [
      Address.fromString("0x3269b830b61b3186dc6d2f57cab118e2fbc3e2df"), // 2026-11-17, contracts-v2 #501, #505, #506
      Address.fromString("0x86013382f943c6214e1433d1e64936f4000925cb"), // 2026-11-11, #501
      Address.fromString("0x43d937f91ec7597c096a1e2e6b7cbd2ddcaeb23d"),
      Address.fromString("0x664814f5bd5e6e617742029fa781bbee6c230dc0"),
      Address.fromString("0xc927bcaa77cd7be283518760896be0cf3cfbe08d"), // used by the ENS app until 2026-12
      Address.fromString("0xfaa23592aca10a6d8875b18ea86954e8eb6d8d72"),
      Address.fromString("0x75ff9adbcfce2469b097ac68f6ae650eae1351bb"),
    ];
  }
  if (network == "sepolia") {
    return [
      Address.fromString("0xfbf40d9eb1938c88609144c0307343a0ff42d1f1"), // 2026-12-07
      // From the retired deployment; its factory still works.
      Address.fromString("0x0822d199699f0a9d378617817a1439663234a126"), // #501
      Address.fromString("0x9bd8a88719068d09ecee662f36c0e3856708366a"),
    ];
  }
  log.critical(
    "getUserRegistryImplAddresses: no UserRegistry implementation address configured for network '{}'. Refusing to silently return an empty list (which would misclassify every USER registry as UNKNOWN) — add the real address for this network or fix the manifest's network label.",
    [network]
  );
  return [];
}

export function isUserRegistryImpl(implementation: Bytes): boolean {
  return includes(getUserRegistryImplAddresses(), implementation);
}

export function getWrapperRegistryImplAddresses(): Address[] {
  let network = dataSource.network();
  if (network == "mainnet") {
    return [Address.fromString("0xe86a4ef4d7a210aaa1d6a9594fc7add7cd2cf888")];
  }
  if (network == "sepolia") {
    return [
      Address.fromString("0x5e3f47539c2f3792a8ebf71e420f957ddf07f5dc"), // 2026-12-07
      // From the retired deployment; its factory still works.
      Address.fromString("0xbe768b63e5fbbfbb0ae97e9064e0002df8001880"),
    ];
  }
  log.critical(
    "getWrapperRegistryImplAddresses: no WrapperRegistry implementation address configured for network '{}'. Refusing to silently return an empty list (which would misclassify every WRAPPER registry as UNKNOWN) — add the real address for this network or fix the manifest's network label.",
    [network]
  );
  return [];
}

export function isWrapperRegistryImpl(implementation: Bytes): boolean {
  return includes(getWrapperRegistryImplAddresses(), implementation);
}

// Registry implementations from before contracts-v2 #501. Their unregister()
// leaves the slot's resolver and subregistry in place; every later contracts-v2
// one clears both without emitting events. An implementation that is not on
// the list is assumed to be a later one, so that the next ENS deployment is
// handled before this file knows it. The assumption is wrong for a copy of the
// older code deployed at another address: its unregistered slots lose both
// fields here and keep them on chain. That only shows if such a name is
// renewed after it was unregistered; until then it resolves to nothing either
// way. Add the address here if one comes into use.
function getUnregisterKeepingImplAddresses(): Address[] {
  let network = dataSource.network();
  if (network == "mainnet") {
    return [
      Address.fromString("0xc927bcaa77cd7be283518760896be0cf3cfbe08d"),
      Address.fromString("0xfaa23592aca10a6d8875b18ea86954e8eb6d8d72"),
      Address.fromString("0x43d937f91ec7597c096a1e2e6b7cbd2ddcaeb23d"),
      Address.fromString("0x664814f5bd5e6e617742029fa781bbee6c230dc0"),
      Address.fromString("0x75ff9adbcfce2469b097ac68f6ae650eae1351bb"),
      Address.fromString("0xe86a4ef4d7a210aaa1d6a9594fc7add7cd2cf888"), // WrapperRegistry
    ];
  }
  if (network == "sepolia") {
    return [
      // From the deployments before the current one.
      Address.fromString("0x9bd8a88719068d09ecee662f36c0e3856708366a"),
      Address.fromString("0xbe768b63e5fbbfbb0ae97e9064e0002df8001880"), // WrapperRegistry
      // Older still, deployed through neither indexed factory. Its proxies get
      // this implementation from their own Upgraded event, so their kind stays
      // UNKNOWN.
      Address.fromString("0xa80338aaa8d23831cea25e858d1774534abb0263"),
    ];
  }
  return [];
}

// Whether the registry's unregister() also clears the slot's resolver and
// subregistry. A registry runs the implementation its proxy was deployed with
// or upgraded to (handleUpgraded). The RootRegistry and ETHRegistry are not
// proxies and have none: mainnet's predate #501, Sepolia's (2026-12-07)
// include it. Any other registry without one was not deployed through a
// VerifiableFactory; its code is unknown, and its slots are left as they are.
export function clearsOnUnregister(
  registry: Address,
  implementation: Bytes | null
): boolean {
  if (implementation) {
    return !includes(getUnregisterKeepingImplAddresses(), implementation!);
  }
  if (
    registry.equals(getRootRegistryAddress()) ||
    registry.equals(getEthRegistryAddress())
  ) {
    return dataSource.network() != "mainnet";
  }
  return false;
}

// ENSV1Resolver: the resolver ENSv2 sets on names reserved for migration. It
// forwards to the ENSv1 registry and has no records of its own, so names that
// point at it are never tracked as resolver attachments.
export function getEnsV1ResolverAddress(): Address {
  let network = dataSource.network();
  if (network == "mainnet") {
    return Address.fromString("0x394d8eb4a4fdf599384deab25f31d111d755c398");
  }
  if (network == "sepolia") {
    return Address.fromString("0x551480f1492c616526badad2c84ae3e13524c9f6");
  }
  log.critical(
    "getEnsV1ResolverAddress: no ENSV1Resolver address configured for network '{}'. Add the real address for this network or fix the manifest's network label.",
    [network]
  );
  return Address.zero();
}

// StandaloneHCAFactory (HCA = Hierarchical Context Authority, an optional
// ENS execution account — see contracts-v2/docs/HCA.md) deploys its proxies
// through a VerifiableFactory, so every HCA fires the same ProxyDeployed event
// a registry does. These get an ENSv2HCA row. The current one is first.
export function getStandaloneHCAImplAddresses(): Address[] {
  let network = dataSource.network();
  if (network == "mainnet") {
    return [Address.fromString("0x116f462fa078ec0009e9b25dcd60309e70aac4f4")];
  }
  if (network == "sepolia") {
    return [
      Address.fromString("0x33a32aecf5309da11d03bf21478e6b7c41d9f75e"),
      Address.fromString("0xc940e5c5bf263c0e097054aecf73826769a72cee"), // retired deployment
    ];
  }
  log.critical(
    "getStandaloneHCAImplAddresses: no StandaloneHCA implementation address configured for network '{}'. Refusing to silently return an empty list (which would leave every HCA without an ENSv2HCA row) — add the real address for this network or fix the manifest's network label.",
    [network]
  );
  return [];
}

export function isStandaloneHCAImpl(implementation: Bytes): boolean {
  return includes(getStandaloneHCAImplAddresses(), implementation);
}

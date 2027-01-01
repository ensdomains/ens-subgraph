// Registry discovery and shared registry and root-namespace creation helpers.
//
// A registry's own events are indexed once it has a data source
// (ENSv2Registry.indexed). The RootRegistry and ETHRegistry are static data
// sources. Every other registry gets a dynamic one from whichever of these
// comes first (startIndexingRegistry):
//   - ProxyDeployed from a VerifiableFactory, when the implementation is a
//     known registry (handleProxyDeployed),
//   - its own first URIUpdated, LabelRegistered, LabelReserved or
//     ParentUpdated, seen by the addressless ENSv2RegistryDiscovery source.
//     This is what covers registries that were not deployed through a
//     factory, and those running an implementation ensv2Constants.ts does
//     not list yet. ENS's own registry proxies emit URIUpdated while they are
//     initialized, so they are indexed from the block they are created in.
// Each network has two factories: the current one and the one it replaced,
// which keeps working and is still used (VerifiableFactoryLegacy).
// An address that is only named by another registry (as a subregistry or a
// parent) gets a row and no data source: any address can be named, at the
// cost of one event, and a data source is kept for the life of the subgraph.
import { Address, Bytes, ethereum } from "@graphprotocol/graph-ts";

import { ROOT_NODE } from "./utils";
import { appendRegistryNamespaceIndex, namespaceId } from "./ensv2Utils";
import {
  getEthRegistryAddress,
  getRootRegistryAddress,
  isStandaloneHCAImpl,
  isUserRegistryImpl,
  isWrapperRegistryImpl,
} from "./ensv2Constants";
import {
  ENSv2FactoryProxy,
  ENSv2HCA,
  ENSv2Namespace,
  ENSv2Registry,
} from "./types/schema";
import {
  LabelRegistered,
  LabelReserved,
  ParentUpdated,
  URIUpdated,
} from "./types/RootRegistry/PermissionedRegistry";
import { ProxyDeployed } from "./types/VerifiableFactory/VerifiableFactory";
import { ENSv2Registry as ENSv2RegistryTemplate } from "./types/templates";

// Classifies purely from the address (+ implementation, for the
// template-discovered case), so it gives the same answer no matter which
// event/call site first causes a registry row to be created — RootRegistry's
// own first event, ETHRegistry's own first event, a SubregistryUpdated
// linking a child registry in, or a ParentUpdated referencing it, all agree.
// getOrCreateRegistry only sets kind once (on creation), so if any call site
// passed a hardcoded "UNKNOWN" instead of this, whichever event happened to
// create the row first would wrongly freeze it at UNKNOWN forever.
//
// `implementation` is null for a registry that was not deployed through a
// factory, or was named by another registry before it was deployed (the
// address is counterfactual). The latter is classified when ProxyDeployed
// arrives; the former stays UNKNOWN.
export function kindForAddress(
  address: Address,
  implementation: Bytes | null = null
): string {
  if (address.equals(getRootRegistryAddress())) {
    return "ROOT";
  }
  if (address.equals(getEthRegistryAddress())) {
    return "ETH";
  }
  if (implementation) {
    if (isUserRegistryImpl(implementation)) {
      return "USER";
    }
    if (isWrapperRegistryImpl(implementation)) {
      return "WRAPPER";
    }
  }
  return "UNKNOWN";
}

export function getOrCreateRegistry(
  id: Bytes,
  address: Address,
  block: ethereum.Block
): ENSv2Registry {
  let registry = ENSv2Registry.load(id);
  if (registry == null) {
    let implementation: Bytes | null = null;
    let proxy = ENSv2FactoryProxy.load(address);
    if (proxy != null) {
      implementation = proxy.implementation;
    }
    registry = new ENSv2Registry(id);
    registry.address = address;
    registry.kind = kindForAddress(address, implementation);
    registry.implementation = implementation;
    registry.namespaceCount = 0;
    registry.materializedNamespaces = new Array<Bytes>();
    registry.canonicalMaterializations = 0;
    registry.aliasMaterializations = 0;
    registry.indexed = isStaticRegistry(address);
    registry.slotCount = 0;
    registry.discoveredAt = block.timestamp;
    registry.createdAtBlock = block.number;
    registry.updatedAtBlock = block.number;
    registry.save();
  }
  return registry;
}

// The RootRegistry and ETHRegistry are static data sources in the manifest.
function isStaticRegistry(address: Address): boolean {
  return (
    address.equals(getRootRegistryAddress()) ||
    address.equals(getEthRegistryAddress())
  );
}

// Makes sure the registry's own events are indexed: creates its row if it
// has none and, the first time, its dynamic data source. A data source
// created in a block also receives that block's earlier events, so the event
// that led here reaches the registry mapping too.
function startIndexingRegistry(
  address: Address,
  block: ethereum.Block
): ENSv2Registry {
  let registry = getOrCreateRegistry(address, address, block);
  if (!registry.indexed) {
    ENSv2RegistryTemplate.create(address);
    registry.indexed = true;
    registry.save();
  }
  return registry;
}

// ENSv2RegistryDiscovery: an addressless data source for the events a
// registry emits before or when its first name exists. The handlers only
// make sure the emitting registry is indexed; the registry's own data source
// handles the event itself. A registry that declares its parent or registers
// names before any parent links it is picked up here, so its declaration and
// those names are known when the link arrives.
export function handleRegistryLabelRegistered(event: LabelRegistered): void {
  startIndexingRegistry(event.address, event.block);
}

export function handleRegistryLabelReserved(event: LabelReserved): void {
  startIndexingRegistry(event.address, event.block);
}

export function handleRegistryParentUpdated(event: ParentUpdated): void {
  startIndexingRegistry(event.address, event.block);
}

// UserRegistry and WrapperRegistry emit this in initialize(), and no other
// proxy a VerifiableFactory deploys for ENS (resolver, HCA) has it. Starting
// here keeps the URI a registry was created with, and an upgrade it makes
// before its first name.
export function handleRegistryURIUpdated(event: URIUpdated): void {
  startIndexingRegistry(event.address, event.block);
}

export function getOrCreateRootNamespace(
  rootRegistryId: Bytes,
  block: ethereum.Block
): ENSv2Namespace {
  let rootNamehash = ROOT_NODE;
  let id = namespaceId(rootRegistryId, rootNamehash);
  let namespace = ENSv2Namespace.load(id);
  if (namespace == null) {
    namespace = new ENSv2Namespace(id);
    namespace.registry = rootRegistryId;
    // Root has no name; leave the nullable field unset.
    namespace.baseNamehash = rootNamehash;
    namespace.active = true;
    namespace.materialized = true;
    namespace.backfilled = true;
    namespace.backfillCursor = 0;
    namespace.backfillQueued = false;
    namespace.canonical = true;
    namespace.pathCount = 0;
    namespace.createdAt = block.timestamp;
    namespace.createdAtBlock = block.number;
    namespace.updatedAtBlock = block.number;
    namespace.save();

    // materializePathsForSlot projects a registration under the registry's
    // materializedNamespaces; the index row keeps every namespace enumerable.
    let registry = ENSv2Registry.load(rootRegistryId)!;
    appendRegistryNamespaceIndex(registry, namespace);
    registry = ENSv2Registry.load(rootRegistryId)!;
    let materialized = registry.materializedNamespaces;
    materialized.push(namespace.id);
    registry.materializedNamespaces = materialized;
    registry.save();
  }
  return namespace;
}

// A VerifiableFactory deploys registry, resolver and HCA proxies, and anyone
// can deploy a proxy of anything through it. Every one is recorded with its
// implementation. Only a known registry implementation makes it a registry
// here: a new HCA or resolver implementation must not add an ENSv2Registry
// row and a permanent data source per proxy. A registry on an implementation
// not listed yet is started by its own first event (ENSv2RegistryDiscovery).
// For ENS's own registries that is URIUpdated during initialization, just
// before this event, which then fills the implementation in below; one that
// starts later finds it in the record. (A third-party registry that emits
// none of those events when it is created can upgrade in an earlier block
// unseen. Role grants are seen: the PermissionedResolver source handles
// EACRolesChanged from any address.)
export function handleProxyDeployed(event: ProxyDeployed): void {
  let address = event.params.proxyAddress;
  let implementation = event.params.implementation;

  // Preserve idempotence if the same deployment event is ever replayed.
  if (ENSv2FactoryProxy.load(address) == null) {
    let proxy = new ENSv2FactoryProxy(address);
    proxy.factory = event.address;
    proxy.implementation = implementation;
    proxy.deployer = event.params.sender;
    proxy.discoveredAt = event.block.timestamp;
    proxy.createdAtBlock = event.block.number;
    proxy.save();
  }

  if (isStandaloneHCAImpl(implementation) && ENSv2HCA.load(address) == null) {
    let hca = new ENSv2HCA(address);
    hca.implementation = implementation;
    hca.deployer = event.params.sender;
    hca.discoveredAt = event.block.timestamp;
    hca.createdAtBlock = event.block.number;
    hca.save();
  }

  if (isUserRegistryImpl(implementation) || isWrapperRegistryImpl(implementation)) {
    startIndexingRegistry(address, event.block);
  }

  // A row may exist from before this event: another registry named the
  // counterfactual address, or the proxy emitted a URI or parent event while it
  // was being initialized. It was created without an implementation and so
  // classified UNKNOWN; classify it now the way a fresh row would be.
  let registry = ENSv2Registry.load(address);
  if (registry == null) {
    return;
  }
  registry.implementation = implementation;
  if (registry.kind == "UNKNOWN") {
    registry.kind = kindForAddress(address, implementation);
  }
  registry.save();
}

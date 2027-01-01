import { Address, Bytes } from "@graphprotocol/graph-ts";
import {
  assert,
  dataSourceMock,
  newMockEvent,
  test,
} from "matchstick-as/assembly/index";
import {
  getOrCreateRegistry,
  handleProxyDeployed,
  handleRegistryLabelRegistered,
  handleRegistryURIUpdated,
} from "../src/ensv2Discovery";
import { handleURIUpdated } from "../src/ensv2Registry";
import {
  createLabelRegisteredEvent,
  createProxyDeployedEvent,
  createURIUpdatedEvent,
  FACTORY,
  SENDER,
  slotToken,
} from "./ensv2TestEvents";

const PROXY_ADDRESS = "0x11111111111111111111111111111111111111aa";
const IMPLEMENTATION = "0x22222222222222222222222222222222222222bb";
// Must match ensv2Constants.ts's sepolia-network return values exactly —
// deliberately hardcoded here (not imported) so a test breaks if that file's
// constants ever drift, rather than tautologically always agreeing with them.
const USER_REGISTRY_IMPL = "0xfbf40d9eb1938c88609144c0307343a0ff42d1f1";
const WRAPPER_REGISTRY_IMPL = "0x5e3f47539c2f3792a8ebf71e420f957ddf07f5dc";
const PERMISSIONED_RESOLVER_IMPL = "0x2d686e0a740e7bae291e2ebb342f0222a1ccfe9c";
const STANDALONE_HCA_IMPL = "0x33a32aecf5309da11d03bf21478e6b7c41d9f75e";

// Anyone can deploy a proxy of anything through a VerifiableFactory, and a
// new HCA or resolver implementation deploys thousands. Only a known registry
// implementation makes the proxy a registry; the rest are recorded.
// (matchstick cannot show that ENSv2RegistryTemplate.create() ran; `indexed`
// is set together with it.)
test("handleProxyDeployed records a proxy of an unknown implementation without making it a registry", () => {
  dataSourceMock.setNetwork("sepolia");

  handleProxyDeployed(createProxyDeployedEvent(PROXY_ADDRESS, IMPLEMENTATION));

  let id = Address.fromString(PROXY_ADDRESS).toHexString();
  assert.notInStore("ENSv2Registry", id);
  assert.notInStore("ENSv2HCA", id);
  assert.fieldEquals("ENSv2FactoryProxy", id, "factory", FACTORY);
  assert.fieldEquals("ENSv2FactoryProxy", id, "implementation", IMPLEMENTATION);
  assert.fieldEquals("ENSv2FactoryProxy", id, "deployer", SENDER.toLowerCase());
});

test("handleProxyDeployed classifies a UserRegistry implementation as USER", () => {
  dataSourceMock.setNetwork("sepolia");

  // This file has no clearStore()/beforeEach between tests, so each test
  // needs its own proxy address — reusing PROXY_ADDRESS would load the
  // already-created row from an earlier test instead of creating a fresh
  // one (getOrCreateRegistry is a no-op once a row exists at that id).
  let userProxyAddress = "0x33333333333333333333333333333333333333cc";
  let event = createProxyDeployedEvent(userProxyAddress, USER_REGISTRY_IMPL);
  handleProxyDeployed(event);

  let id = Address.fromString(userProxyAddress).toHexString();
  assert.fieldEquals("ENSv2Registry", id, "kind", "USER");
});

test("handleProxyDeployed classifies a WrapperRegistry implementation as WRAPPER", () => {
  dataSourceMock.setNetwork("sepolia");

  let wrapperProxyAddress = "0x44444444444444444444444444444444444444dd";
  let event = createProxyDeployedEvent(wrapperProxyAddress, WRAPPER_REGISTRY_IMPL);
  handleProxyDeployed(event);

  let id = Address.fromString(wrapperProxyAddress).toHexString();
  assert.fieldEquals("ENSv2Registry", id, "kind", "WRAPPER");
});

// The retired Sepolia deployment's factory still works.
test("handleProxyDeployed classifies the retired Sepolia WrapperRegistry implementation as WRAPPER", () => {
  dataSourceMock.setNetwork("sepolia");

  let proxy = "0x44444444444444444444444444444444444444de";
  handleProxyDeployed(
    createProxyDeployedEvent(proxy, "0xbe768b63e5fbbfbb0ae97e9064e0002df8001880")
  );

  let id = Address.fromString(proxy).toHexString();
  assert.fieldEquals("ENSv2Registry", id, "kind", "WRAPPER");
  assert.fieldEquals("ENSv2Registry", id, "indexed", "true");
});

test("handleProxyDeployed creates no registry row for a PermissionedResolver implementation", () => {
  dataSourceMock.setNetwork("sepolia");

  let resolverProxyAddress = "0x55555555555555555555555555555555555555ee";
  let event = createProxyDeployedEvent(resolverProxyAddress, PERMISSIONED_RESOLVER_IMPL);
  handleProxyDeployed(event);

  let id = Address.fromString(resolverProxyAddress).toHexString();
  assert.notInStore("ENSv2Registry", id);
  assert.fieldEquals("ENSv2FactoryProxy", id, "implementation", PERMISSIONED_RESOLVER_IMPL);
});

// StandaloneHCAFactory shares this VerifiableFactory instance rather than
// deploying its own, so an HCA deployment fires the identical ProxyDeployed
// event a registry deployment does. Store a dedicated ENSv2HCA row rather
// than an ENSv2Registry row.
test("handleProxyDeployed skips templating and creates an ENSv2HCA row, not an ENSv2Registry row, for a StandaloneHCA implementation", () => {
  dataSourceMock.setNetwork("sepolia");

  let hcaProxyAddress = "0x66666666666666666666666666666666666666ff";
  let event = createProxyDeployedEvent(hcaProxyAddress, STANDALONE_HCA_IMPL);
  handleProxyDeployed(event);

  let id = Address.fromString(hcaProxyAddress).toHexString();
  assert.notInStore("ENSv2Registry", id);
  assert.fieldEquals(
    "ENSv2HCA",
    id,
    "implementation",
    Address.fromString(STANDALONE_HCA_IMPL).toHexString()
  );
  assert.fieldEquals(
    "ENSv2HCA",
    id,
    "deployer",
    Address.fromString(SENDER).toHexString()
  );
});

test("handleProxyDeployed is idempotent for a duplicate ProxyDeployed on the same address", () => {
  dataSourceMock.setNetwork("sepolia");

  let duplicateProxyAddress = "0x77777777777777777777777777777777777777aa";
  let event = createProxyDeployedEvent(duplicateProxyAddress, USER_REGISTRY_IMPL);
  handleProxyDeployed(event);
  // Same address, same implementation, processed a second time -- e.g. a
  // reorg replay. getOrCreateRegistry's own load-or-new guard must make
  // this a no-op, not a second row or an error.
  handleProxyDeployed(event);

  let id = Address.fromString(duplicateProxyAddress).toHexString();
  assert.fieldEquals("ENSv2Registry", id, "kind", "USER");
  assert.fieldEquals(
    "ENSv2Registry",
    id,
    "implementation",
    Address.fromString(USER_REGISTRY_IMPL).toHexString()
  );
});

test("mainnet: every deployed UserRegistry implementation classifies as USER, whichever factory deployed it", () => {
  dataSourceMock.setNetwork("mainnet");
  const CURRENT_FACTORY = "0x6b9bcaad92b05ed24d3e01950048b73e8633053f";
  const LEGACY_FACTORY = "0x77510ba162dfea3d8989e3f0928a691b345730d2";
  let implementations = [
    "0x3269b830b61b3186dc6d2f57cab118e2fbc3e2df",
    "0x86013382f943c6214e1433d1e64936f4000925cb",
    "0x43d937f91ec7597c096a1e2e6b7cbd2ddcaeb23d",
    "0x664814f5bd5e6e617742029fa781bbee6c230dc0",
    "0xc927bcaa77cd7be283518760896be0cf3cfbe08d",
    "0xfaa23592aca10a6d8875b18ea86954e8eb6d8d72",
    "0x75ff9adbcfce2469b097ac68f6ae650eae1351bb",
  ];
  for (let i = 0; i < implementations.length; i++) {
    let current = "0x55555555555555555555555555555555555555a" + i.toString();
    let legacy = "0x55555555555555555555555555555555555555b" + i.toString();
    handleProxyDeployed(createProxyDeployedEvent(current, implementations[i], CURRENT_FACTORY));
    handleProxyDeployed(createProxyDeployedEvent(legacy, implementations[i], LEGACY_FACTORY));
    assert.fieldEquals("ENSv2Registry", current, "kind", "USER");
    assert.fieldEquals("ENSv2Registry", current, "indexed", "true");
    assert.fieldEquals("ENSv2FactoryProxy", current, "factory", CURRENT_FACTORY);
    assert.fieldEquals("ENSv2Registry", legacy, "kind", "USER");
    assert.fieldEquals("ENSv2FactoryProxy", legacy, "factory", LEGACY_FACTORY);
  }

  dataSourceMock.setNetwork("sepolia");
});

// The next UserRegistry implementation will be used before this subgraph
// lists it.
test("a registry on an implementation not listed yet is indexed from its first name, with its implementation", () => {
  dataSourceMock.setNetwork("sepolia");
  let proxy = "0x99999999999999999999999999999999999999a1";
  handleProxyDeployed(createProxyDeployedEvent(proxy, IMPLEMENTATION));
  assert.notInStore("ENSv2Registry", proxy);

  handleRegistryLabelRegistered(
    createLabelRegisteredEvent(proxy, slotToken(1), Bytes.fromI32(900), "first")
  );
  assert.fieldEquals("ENSv2Registry", proxy, "indexed", "true");
  assert.fieldEquals("ENSv2Registry", proxy, "kind", "UNKNOWN");
  assert.fieldEquals("ENSv2Registry", proxy, "implementation", IMPLEMENTATION);
});

// initialize() emits URIUpdated before the factory's ProxyDeployed, and the
// registry's own data source gets the block's events after both.
test("a registry on an implementation not listed yet keeps the URI it was created with", () => {
  dataSourceMock.setNetwork("sepolia");
  let proxy = "0x99999999999999999999999999999999999999a3";
  let renderer = "0x0f5b101b6fc626b9b210bb5e70f60f3dd9ca0d96";
  let uriUpdated = createURIUpdatedEvent(
    proxy, "https://example.invalid/{id}", renderer, "0x0000000000000000000000000000000000000000"
  );
  handleRegistryURIUpdated(uriUpdated);
  assert.fieldEquals("ENSv2Registry", proxy, "indexed", "true");
  handleProxyDeployed(createProxyDeployedEvent(proxy, IMPLEMENTATION));
  handleURIUpdated(uriUpdated);

  assert.fieldEquals("ENSv2Registry", proxy, "kind", "UNKNOWN");
  assert.fieldEquals("ENSv2Registry", proxy, "implementation", IMPLEMENTATION);
  assert.fieldEquals("ENSv2Registry", proxy, "uri", "https://example.invalid/{id}");
  assert.fieldEquals("ENSv2Registry", proxy, "uriRenderer", renderer);
});

test("a listed registry that emits URIUpdated before its ProxyDeployed is classified", () => {
  dataSourceMock.setNetwork("sepolia");
  let proxy = "0x99999999999999999999999999999999999999a4";
  handleRegistryURIUpdated(
    createURIUpdatedEvent(proxy, "", SENDER, "0x0000000000000000000000000000000000000000")
  );
  handleProxyDeployed(createProxyDeployedEvent(proxy, USER_REGISTRY_IMPL));
  assert.fieldEquals("ENSv2Registry", proxy, "kind", "USER");
  assert.fieldEquals("ENSv2Registry", proxy, "implementation", USER_REGISTRY_IMPL);
});

test("a factory proxy first named by another registry afterwards still gets its implementation", () => {
  dataSourceMock.setNetwork("sepolia");
  let proxy = "0x99999999999999999999999999999999999999a2";
  handleProxyDeployed(createProxyDeployedEvent(proxy, IMPLEMENTATION));
  let address = Address.fromString(proxy);
  getOrCreateRegistry(address, address, newMockEvent().block);
  assert.fieldEquals("ENSv2Registry", proxy, "implementation", IMPLEMENTATION);
  assert.fieldEquals("ENSv2Registry", proxy, "indexed", "false");
});

// SubregistryUpdated/ParentUpdated can reference a registry address before
// its ProxyDeployed is processed (data sources with different start blocks,
// or a testnet redeploy). getOrCreateRegistry then creates the row with no
// implementation, so it is classified UNKNOWN. ProxyDeployed must reclassify
// it once the implementation is known instead of leaving it frozen.
test("handleProxyDeployed reclassifies a registry row created UNKNOWN by an earlier reference", () => {
  dataSourceMock.setNetwork("sepolia");

  let earlyProxyAddress = "0x88888888888888888888888888888888888888aa";
  let address = Address.fromString(earlyProxyAddress);
  let id = address.toHexString();

  // What handleSubregistryUpdated does for a not-yet-deployed child.
  getOrCreateRegistry(address, address, newMockEvent().block);
  assert.fieldEquals("ENSv2Registry", id, "kind", "UNKNOWN");
  assert.fieldEquals("ENSv2Registry", id, "implementation", "null");

  handleProxyDeployed(createProxyDeployedEvent(earlyProxyAddress, USER_REGISTRY_IMPL));
  assert.fieldEquals("ENSv2Registry", id, "kind", "USER");
  assert.fieldEquals(
    "ENSv2Registry",
    id,
    "implementation",
    Address.fromString(USER_REGISTRY_IMPL).toHexString()
  );

  // Still UNKNOWN after ProxyDeployed when the implementation itself is
  // unrecognized: reclassification never invents a kind.
  let unknownProxyAddress = "0x88888888888888888888888888888888888888bb";
  let unknownAddress = Address.fromString(unknownProxyAddress);
  getOrCreateRegistry(unknownAddress, unknownAddress, newMockEvent().block);
  handleProxyDeployed(createProxyDeployedEvent(unknownProxyAddress, IMPLEMENTATION));
  assert.fieldEquals("ENSv2Registry", unknownAddress.toHexString(), "kind", "UNKNOWN");
  assert.fieldEquals("ENSv2Registry", unknownAddress.toHexString(), "implementation", IMPLEMENTATION);
});

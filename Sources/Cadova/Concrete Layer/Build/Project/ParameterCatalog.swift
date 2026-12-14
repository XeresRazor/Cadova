import Foundation
import Synchronization

/// A description of one customizer parameter, as a customizer needs to present it.
internal struct ParameterDescriptor: Sendable, Hashable {
    let key: String
    let label: String
    let kind: ParameterKind
    let defaultValue: String
    let minimum: String?
    let maximum: String?
    let step: String?
    let unit: String?
    let description: String?
    /// The customizer section the parameter is listed under, if any
    var section: String? = nil
    /// Help a customizer shows in a popover, if any. Never empty.
    var help: ParameterHelp? = nil
}

extension ParameterDescriptor {
    /// A parameter's key: an opaque digest of the file it's declared in and its label. Moving a
    /// declaration within its file keeps its key, so values a visitor saved still fit after the model
    /// is edited, while renaming the label or moving the declaration to another file gives it a new
    /// one. The digest doesn't reveal the model's source, and is only hexadecimal digits, which suit
    /// JSON, addresses and element IDs alike.
    static func key(label: String, fileID: String) -> String {
        var hasher = StableHasher()
        for text in [fileID, label] {
            let bytes = Array(text.utf8)
            hasher.combine(bytes.count)
            hasher.combine(bytes: bytes)
        }
        let digest = hasher.finalize()
        return [digest.high, digest.low].map { word in
            let hex = String(word, radix: 16)
            return String(repeating: "0", count: 16 - hex.count) + hex
        }.joined()
    }
}

/// Where a parameter is declared. Only the file takes part in its key; the line and column tell
/// declarations apart, so that two with the same label in one file can be reported.
internal struct ParameterSite: Sendable, Hashable, Comparable {
    let fileID: String
    let line: Int
    let column: Int

    static func < (lhs: Self, rhs: Self) -> Bool {
        (lhs.fileID, lhs.line, lhs.column) < (rhs.fileID, rhs.line, rhs.column)
    }
}

/// The declarations of the parameters a build creates or reads, by key, to find labels declared more
/// than once in one file. Those would share a key, and with it a value, so a build that has any
/// fails. Every use of one declaration is the same site, so a declaration that several models read
/// is still one parameter.
internal final class ParameterDeclarations: Sendable {
    @TaskLocal static var current: ParameterDeclarations? = nil

    private let state = Mutex<[String: Declarations]>([:])

    private struct Declarations {
        let label: String
        var sites: Set<ParameterSite>
    }

    /// Two or more declarations of one label in one file.
    struct Duplicate: Sendable, Equatable, CustomStringConvertible {
        let label: String
        let fileID: String
        /// Where each declaration is, in the order of the file
        let sites: [ParameterSite]

        var description: String {
            let places: String
            if Set(sites.map(\.line)).count == sites.count {
                places = (sites.count == 1 ? "line " : "lines ") + Self.list(sites.map { "\($0.line)" })
            } else {
                places = Self.list(sites.map { "line \($0.line), column \($0.column)" })
            }
            return """
                Parameter "\(label)" is declared more than once in \(fileID), on \(places). A parameter \
                is identified by its file and label, so a label can only be declared once in a file. Give \
                each of these parameters a label of its own.
                """
        }

        private static func list(_ items: [String]) -> String {
            guard let last = items.last, items.count > 1 else { return items.first ?? "" }
            return items.dropLast().joined(separator: ", ") + " and " + last
        }
    }

    func register(key: String, label: String, site: ParameterSite) {
        state.withLock { declarations in
            declarations[key, default: Declarations(label: label, sites: [])].sites.insert(site)
        }
    }

    /// The labels declared more than once in a file, ordered by file and label
    var duplicates: [Duplicate] {
        state.withLock { declarations in
            declarations.values.filter { $0.sites.count > 1 }.map { entry in
                let sites = entry.sites.sorted()
                return Duplicate(label: entry.label, fileID: sites[0].fileID, sites: sites)
            }
        }.sorted { ($0.fileID, $0.label) < ($1.fileID, $1.label) }
    }

    /// Runs part of a build with a new set of declarations, and returns what it made along with the
    /// labels it declared more than once in a file.
    static func checking<T>(_ body: () async throws -> T) async rethrows -> (T, duplicates: [Duplicate]) {
        let declarations = ParameterDeclarations()
        let result = try await $current.withValue(declarations) { try await body() }
        return (result, declarations.duplicates)
    }
}

/// Collects the parameters a model declares or reads while it's built.
///
/// A parameter records itself both when it's created and when it's read, so parameters stored in
/// a geometry are found even if the model never reads them with its default values, and
/// parameters declared as local variables in a `body` are found when it runs.
///
/// Each geometry's `body` records into a recorder of its own, whose parameters go into the
/// geometry's result as a ``ParameterList``, which keeps them in the order of the code rather than
/// the order the build happens to run in. Everything recorded below the recorder a build started
/// with also goes to that one, so a parameter whose result an operation drops is still found.
internal final class ParameterRecorder: Sendable {
    @TaskLocal static var current: ParameterRecorder? = nil

    /// The recorder the build started with, or nil if this is the one
    private let root: ParameterRecorder?

    /// Whether parameters are recorded as they're declared, or only when they're read
    private let recordsDeclarations: Bool

    private let state = Mutex<State>(State())

    private struct State {
        var descriptors: [String: ParameterDescriptor] = [:]
        var parameters: [ParameterDescriptor] = []
        var conflictingKeys: Set<String> = []
    }

    init(recordsDeclarations: Bool = true) {
        root = nil
        self.recordsDeclarations = recordsDeclarations
    }

    private init(root: ParameterRecorder) {
        self.root = root
        recordsDeclarations = root.recordsDeclarations
    }

    /// A recorder for part of the build, whose parameters also go to the one the build started with
    func nested() -> ParameterRecorder {
        ParameterRecorder(root: root ?? self)
    }

    /// Records a parameter. Every use of one declaration is one parameter, described the first way
    /// it's recorded. Uses that describe it differently, such as instances of one geometry given
    /// different defaults, are logged as a warning, since a customizer can only offer one control.
    func record(_ descriptor: ParameterDescriptor) {
        add(descriptor)
        root?.add(descriptor)
    }

    /// Records a parameter as it's declared, unless this recorder only takes the ones that are read
    func recordDeclaration(_ descriptor: ParameterDescriptor) {
        guard recordsDeclarations else { return }
        record(descriptor)
    }

    private func add(_ descriptor: ParameterDescriptor) {
        let conflict: ParameterDescriptor? = state.withLock { state in
            guard let first = state.descriptors[descriptor.key] else {
                state.descriptors[descriptor.key] = descriptor
                state.parameters.append(descriptor)
                return nil
            }
            // Only the recorder the build started with reports, so each conflict is reported once
            guard root == nil, first != descriptor, state.conflictingKeys.insert(descriptor.key).inserted else {
                return nil
            }
            return first
        }
        if let conflict {
            ModelLogger.current.parameterUsedDifferently(conflict, descriptor)
        }
    }

    var parameters: [ParameterDescriptor] {
        state.withLock { $0.parameters }
    }

    /// The keys of parameters whose uses describe them differently
    var conflictingKeys: Set<String> {
        state.withLock { $0.conflictingKeys }
    }

    /// Builds a geometry's body, putting the parameters it uses into the result, ahead of the ones
    /// of the geometry it contains. Nothing is recorded unless a build is recording.
    static func recordingBody<D: Dimensionality>(_ build: () async throws -> BuildResult<D>) async rethrows -> BuildResult<D> {
        guard let current else { return try await build() }
        let recorder = current.nested()
        let result = try await $current.withValue(recorder) { try await build() }
        let parameters = recorder.parameters
        guard !parameters.isEmpty else { return result }
        return result.mergingElements([ObjectIdentifier(ParameterList.self): ParameterList(parameters)])
    }

    /// The parameters that the project and groups around the model being built read in their own
    /// content. Nothing tells which of their models use a value worked out from one, so they belong
    /// to every model in them, ahead of the model's own.
    @TaskLocal static var enclosing: [ParameterDescriptor] = []

    /// Runs a project's or group's content, and returns what it made along with the parameters that
    /// models in it get: the enclosing ones, followed by the ones the content read. A parameter the
    /// content only declares goes to the models that read it, like any other.
    static func recordingEnclosing<T>(_ content: () async -> T) async -> (T, parameters: [ParameterDescriptor]) {
        let recorder = ParameterRecorder(recordsDeclarations: false)
        let result = await $current.withValue(recorder) { await content() }
        return (result, ParameterList.merging(enclosing, recorder.parameters))
    }
}

/// The parameters a geometry and everything in it uses, in the order of the code: each geometry's
/// own, then the ones of the geometry it contains, in order. Every use of one declaration is one
/// parameter, described the first way it appears.
internal struct ParameterList: ResultElement {
    let parameters: [ParameterDescriptor]

    init() {
        parameters = []
    }

    init(_ parameters: [ParameterDescriptor]) {
        self.parameters = parameters
    }

    init(combining lists: [ParameterList]) {
        var keys = Set<String>()
        parameters = lists.flatMap(\.parameters).filter { keys.insert($0.key).inserted }
    }

    /// Lists, combined in order
    static func merging(_ lists: [ParameterDescriptor]...) -> [ParameterDescriptor] {
        ParameterList(combining: lists.map(ParameterList.init)).parameters
    }
}

/// What a customizer's build of one model reports besides the model: the parameters it used, and
/// its title, description, author and license, which can depend on them like its geometry does.
internal struct CustomizerBuildInfo: Encodable {
    let parameters: [ParameterDescriptor]
    let title: String?
    let description: String?
    let author: String?
    let license: String?

    init(parameters: [ParameterDescriptor], metadata: Metadata) {
        self.parameters = parameters
        title = metadata.title
        description = metadata.description
        author = metadata.author
        license = metadata.license
    }
}

/// The parameters of every model in a project, collected for a customizer.
///
/// While a catalog is current, models record their parameters into it instead of being evaluated
/// and written.
internal final class ParameterCatalog: Sendable {
    @TaskLocal static var current: ParameterCatalog? = nil

    /// Where the model being built is declared: its index in the project's content, followed by its
    /// index in each group it's in. Models are built concurrently, so a customizer lists them in
    /// this order rather than the order they finish in.
    @TaskLocal static var position: [Int] = []

    private let models = Mutex<[Model]>([])
    private let projectMetadata = Mutex<Metadata?>(nil)
    private let duplicateDeclarations = Mutex<[ParameterDeclarations.Duplicate]>([])

    /// The labels the project declares more than once in a file. A customizer can't tell those
    /// parameters apart, so a catalog that has any is an error, and isn't written.
    var duplicates: [ParameterDeclarations.Duplicate] {
        duplicateDeclarations.withLock { $0 }
    }

    /// A model's parameters, with the title, description, author and license from its metadata for
    /// a customizer to show.
    struct Model: Sendable, Encodable {
        let name: String
        let title: String?
        let description: String?
        let author: String?
        let license: String?
        /// The names of the groups the model is in, outermost first, which a customizer can list
        /// it under
        let groups: [String]
        let parameters: [ParameterDescriptor]
        let position: [Int]

        private enum CodingKeys: String, CodingKey {
            case name, title, description, author, license, groups, parameters
        }

        func encode(to encoder: any Encoder) throws {
            var container = encoder.container(keyedBy: CodingKeys.self)
            try container.encode(name, forKey: .name)
            try container.encodeIfPresent(title, forKey: .title)
            try container.encodeIfPresent(description, forKey: .description)
            try container.encodeIfPresent(author, forKey: .author)
            try container.encodeIfPresent(license, forKey: .license)
            if !groups.isEmpty { try container.encode(groups, forKey: .groups) }
            try container.encode(parameters, forKey: .parameters)
        }
    }

    /// Collects the parameters of every model in a project, for a customizer.
    ///
    /// Each model's content runs and its geometry is built, so that the parameters it creates and
    /// reads are recorded, but nothing is evaluated or written.
    static func collect(
        options: [ModelOptions],
        @ProjectContentBuilder content: @Sendable @escaping () async -> [BuildDirective]
    ) async -> ParameterCatalog {
        let catalog = ParameterCatalog()
        let (_, duplicates) = await ParameterDeclarations.checking {
            await collect(into: catalog, options: options, content: content)
        }
        catalog.duplicateDeclarations.withLock { $0 = duplicates }
        return catalog
    }

    private static func collect(
        into catalog: ParameterCatalog,
        options: [ModelOptions],
        content: @Sendable @escaping () async -> [BuildDirective]
    ) async {
        await $current.withValue(catalog) {
            let (directives, projectParameters) = await ParameterRecorder.recordingEnclosing {
                await ModelContext(isCollectingModels: true).whileCurrent {
                    await EnvironmentValues.rootEnvironment.whileCurrent { await content() }
                }
            }
            let options = ModelOptions(options + directives.compactMap(\.options))
            catalog.projectMetadata.withLock { $0 = options[Metadata.self] }
            let environment = EnvironmentValues.rootEnvironment.adding(directives: directives)
            let buildables: [any ModelBuildable] = directives.compactMap { $0.group ?? $0.model }
            let context = EvaluationContext()
            _ = await ParameterRecorder.$enclosing.withValue(projectParameters) {
                await buildables.enumerated().asyncMap { index, buildable in
                    await $position.withValue([index]) {
                        await buildable.build(environment: environment, context: context, options: options, URL: nil, filterPath: [])
                    }
                }
            }
        }
    }

    func add(_ model: Model) {
        models.withLock { $0.append(model) }
    }

    /// What a customizer gets: the project's own title, description, author and license, and its models.
    /// A project's metadata also applies to every model that doesn't override it, so a customizer
    /// can tell a model's own title from the project's.
    private struct Listing: Encodable {
        let title: String?
        let description: String?
        let author: String?
        let license: String?
        let models: [Model]
    }

    /// The catalog as JSON, for customizers to read.
    func jsonData() throws -> Data {
        let encoder = JSONEncoder()
        encoder.outputFormatting = [.prettyPrinted, .sortedKeys]
        let metadata = projectMetadata.withLock { $0 }
        return try encoder.encode(Listing(
            title: metadata?.title,
            description: metadata?.description,
            author: metadata?.author,
            license: metadata?.license,
            models: models.withLock { $0 }.sorted { $0.position.lexicographicallyPrecedes($1.position) }
        ))
    }
}

extension ParameterDescriptor: Encodable {
    private enum CodingKeys: String, CodingKey {
        case key, label, type, options, unit, description, section, help
        case defaultValue = "default", minimum, maximum, step
    }

    func encode(to encoder: any Encoder) throws {
        var container = encoder.container(keyedBy: CodingKeys.self)
        try container.encode(key, forKey: .key)
        try container.encode(label, forKey: .label)
        switch kind {
        case .integer: try container.encode("integer", forKey: .type)
        case .number: try container.encode("number", forKey: .type)
        case .angle: try container.encode("angle", forKey: .type)
        case .color: try container.encode("color", forKey: .type)
        case .boolean: try container.encode("boolean", forKey: .type)
        case .text: try container.encode("text", forKey: .type)
        case .choice(let options):
            try container.encode("choice", forKey: .type)
            try container.encode(options.map { ["value": $0.value, "label": $0.label] }, forKey: .options)
        }
        try container.encodeIfPresent(unit, forKey: .unit)
        try container.encodeIfPresent(description, forKey: .description)
        try container.encodeIfPresent(section, forKey: .section)
        try container.encodeIfPresent(help, forKey: .help)
        for (value, key) in [(defaultValue, CodingKeys.defaultValue), (minimum, .minimum), (maximum, .maximum), (step, .step)] {
            guard let value else { continue }
            try encode(value, as: key, in: &container)
        }
    }

    /// Encodes a parameter string as the JSON type that matches the parameter's kind.
    private func encode(_ string: String, as key: CodingKeys, in container: inout KeyedEncodingContainer<CodingKeys>) throws {
        switch kind {
        case .integer:
            if let value = Int(string) { return try container.encode(value, forKey: key) }
        case .number, .angle:
            if let value = Double(string) { return try container.encode(value, forKey: key) }
        case .boolean:
            if let value = Bool(parameterString: string) { return try container.encode(value, forKey: key) }
        case .text, .choice, .color:
            break
        }
        try container.encode(string, forKey: key)
    }
}

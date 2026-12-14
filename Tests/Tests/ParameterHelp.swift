import Foundation
import Testing
@_spi(ParameterInternals) @testable import Cadova

// One declaration used with different sections, as a geometry given a section by its owner is
private struct SectionedSize: Geometry3D {
    let section: String?

    static var sizeKey: String { Self(section: nil).sizeParameter.key }

    var sizeParameter: Parameter<Double> {
        Parameter(wrappedValue: 5, "Size", section: section)
    }

    var body: any Geometry3D {
        Box(sizeParameter.wrappedValue)
    }
}

private func encoded(_ descriptor: ParameterDescriptor) throws -> String {
    let encoder = JSONEncoder()
    encoder.outputFormatting = [.sortedKeys, .withoutEscapingSlashes]
    return String(decoding: try encoder.encode(descriptor), as: UTF8.self)
}

struct ParameterHelpTests {
    @Test func `A string literal is help text only`() {
        let help: ParameterHelp = "Wider is stronger"
        #expect(help.text == "Wider is stronger")
        #expect(help.image == nil && help.imageAlt == nil)
        // Control: an image-only help has no text
        #expect(ParameterHelp.image("a.svg").text == nil)
    }

    @Test func `Help can be made from an image, text or both`() {
        let image = ParameterHelp.image("folds.svg", alt: "Folded strip")
        #expect(image.image == "folds.svg" && image.imageAlt == "Folded strip" && image.text == nil)
        #expect(ParameterHelp.image("folds.svg").imageAlt == nil)

        let text = ParameterHelp.text("Hello")
        #expect(text.text == "Hello" && text.image == nil)

        let both = ParameterHelp(text: "Hello", image: "https://example.com/a.png", alt: "A")
        #expect(both.text == "Hello" && both.image == "https://example.com/a.png" && both.imageAlt == "A")
        #expect(ParameterHelp().text == nil && ParameterHelp().image == nil)
        #expect(both != text)
    }

    @Test func `Help without text or image is treated as none`() {
        @Parameter("Empty", help: ParameterHelp()) var empty = 1
        @Parameter("Empty text", help: "") var emptyText = 1
        @Parameter("Alt only", help: ParameterHelp(alt: "Nothing to describe")) var altOnly = 1
        @Parameter("Text", help: "Something") var text = 1
        @Parameter("Image", help: .image("a.svg")) var image = 1

        #expect(_empty.descriptor.help == nil)
        #expect(_emptyText.descriptor.help == nil)
        #expect(_altOnly.descriptor.help == nil)
        // Controls: real help is kept
        #expect(_text.descriptor.help == "Something")
        #expect(_image.descriptor.help == .image("a.svg"))
    }

    @Test func `Every initializer takes a section and help after the description`() {
        @Parameter("A", description: "d", section: "S", help: "h") var a = 1
        @Parameter("B", in: 1...5, step: 1, description: "d", section: "S", help: "h") var b = 2
        @Parameter("C", unit: "mm", description: "d", section: "S", help: "h") var c = 2.0
        @Parameter("D", in: 1.0...5.0, step: 0.5, unit: "mm", description: "d", section: "S", help: "h") var d = 2.0
        @Parameter("E") var e = 1

        for descriptor in [_a.descriptor, _b.descriptor, _c.descriptor, _d.descriptor] {
            #expect(descriptor.section == "S")
            #expect(descriptor.help == "h")
            #expect(descriptor.description == "d")
        }
        #expect(_e.descriptor.section == nil && _e.descriptor.help == nil)
    }

    @Test func `Section and help are encoded only when set`() throws {
        @Parameter("Plain", in: 1...5) var plain = 2
        @Parameter("Sectioned", section: "Folds") var sectioned = 2
        @Parameter("Helped", help: ParameterHelp(text: "T", image: "f.svg", alt: "F")) var helped = 2
        @Parameter("Image", help: .image("https://x.org/a.png")) var image = 2

        // Exactly the keys parameters had before the new options
        #expect(try encoded(_plain.descriptor)
            == #"{"default":2,"key":"\#(_plain.key)","label":"Plain","maximum":5,"minimum":1,"type":"integer"}"#)
        #expect(try encoded(_sectioned.descriptor)
            == #"{"default":2,"key":"\#(_sectioned.key)","label":"Sectioned","section":"Folds","type":"integer"}"#)
        #expect(try encoded(_helped.descriptor)
            == #"{"default":2,"help":{"alt":"F","image":"f.svg","text":"T"},"key":"\#(_helped.key)","label":"Helped","type":"integer"}"#)
        #expect(try encoded(_image.descriptor)
            == #"{"default":2,"help":{"image":"https:\/\/x.org\/a.png"},"key":"\#(_image.key)","label":"Image","type":"integer"}"#.replacingOccurrences(of: "\\/", with: "/"))
    }

    @Test func `Section and help do not change a parameter's identity`() async throws {
        #expect(SectionedSize(section: "A").sizeParameter.key == SectionedSize(section: "B").sizeParameter.key)
        #expect(SectionedSize(section: nil).sizeParameter.key == SectionedSize(section: "B").sizeParameter.key)

        // Control: the key does depend on the label
        @Parameter("Other size") var other = 5.0
        #expect(_other.key != SectionedSize.sizeKey)

        // A chosen value reaches every use, whatever section it has
        var environment = EnvironmentValues.defaultEnvironment
        environment.parameterValues = [SectionedSize.sizeKey: "9"]
        environment.whileCurrent {
            #expect(SectionedSize(section: "A").sizeParameter.wrappedValue == 9)
            #expect(SectionedSize(section: "B").sizeParameter.wrappedValue == 9)
        }
        // Control: without a chosen value both have the default
        EnvironmentValues.defaultEnvironment.whileCurrent {
            #expect(SectionedSize(section: "A").sizeParameter.wrappedValue == 5)
        }
    }

    @Test func `Models that use a parameter in different sections share it and list it once`() async throws {
        let recorder = ParameterRecorder()
        _ = try await ParameterRecorder.$current.withValue(recorder) {
            try await EvaluationContext().buildResult(
                for: SectionedSize(section: "A").adding { SectionedSize(section: "B").translated(x: 50) },
                in: .defaultEnvironment)
        }
        #expect(recorder.parameters.count == 1)
        #expect(recorder.parameters.first?.section == "A") // described the first way it's recorded
    }

    @Test func `Two models of a project list one shared parameter, each under its own section`() async throws {
        let tempDir = FileManager.default.temporaryDirectory.appending(path: UUID().uuidString)
        try FileManager.default.createDirectory(at: tempDir, withIntermediateDirectories: true)
        defer { try? FileManager.default.removeItem(at: tempDir) }

        let catalog = await ParameterCatalog.collect(options: []) {
            await Model(tempDir.appending(path: "first").path) { SectionedSize(section: "Body") }
            await Model(tempDir.appending(path: "second").path) { SectionedSize(section: "Lid") }
            await Model(tempDir.appending(path: "third").path) { SectionedSize(section: nil) }
        }
        let data = try catalog.jsonData()
        let json = try #require(try JSONSerialization.jsonObject(with: data) as? [String: Any])
        let models = try #require(json["models"] as? [[String: Any]])
        let parameters = models.compactMap { ($0["parameters"] as? [[String: Any]])?.first }
        #expect(parameters.count == 3)
        // One parameter for every model, since one declaration has one key
        #expect(Set(parameters.compactMap { $0["key"] as? String }) == [SectionedSize.sizeKey])
        #expect(parameters.map { $0["section"] as? String } == ["Body", "Lid", nil])
        // One declaration read by every model is not a duplicate
        #expect(catalog.duplicates.isEmpty)
        // Control: a model that has no section has no key for it
        #expect(parameters[2]["section"] == nil)
    }
}

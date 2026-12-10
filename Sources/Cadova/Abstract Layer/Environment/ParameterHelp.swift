import Foundation

/// Help for a ``Parameter``, which a web customizer shows in a popover next to the parameter's label.
///
/// Help is text, an image, or both. A string literal is help with text only:
///
/// ```swift
/// @Parameter("Fold count", section: "Folds", help: "How many times the strip is folded.")
/// var folds = 3
/// ```
///
/// To show an image, name a file or give an address. A file name such as `"folds.svg"` refers to an
/// image file in your package's resources, and an address that starts with `http://` or `https://` is
/// used as it is:
///
/// ```swift
/// @Parameter("Fold count", help: .image("folds.svg", alt: "A strip folded three times"))
/// var folds = 3
///
/// @Parameter("Angle", help: ParameterHelp(text: "Measured from the base.", image: "angle.png", alt: "The angle"))
/// var angle = 30°
/// ```
///
/// Help with neither text nor an image is the same as no help.
///
/// See <doc:WebCustomizer> for where image files come from.
public struct ParameterHelp: Sendable, Hashable, ExpressibleByStringLiteral {
    /// The text a customizer shows. Line breaks are kept, and web addresses become links.
    public let text: String?

    /// A package resource file name such as `"folds.svg"`, or an absolute address starting with
    /// `http://` or `https://`, of an image a customizer shows below the text.
    public let image: String?

    /// A description of the image, for people who can't see it.
    public let imageAlt: String?

    /// Creates help.
    ///
    /// - Parameters:
    ///   - text: The text to show.
    ///   - image: A package resource file name, or an absolute `http://` or `https://` address.
    ///   - alt: A description of the image.
    public init(text: String? = nil, image: String? = nil, alt: String? = nil) {
        self.text = text
        self.image = image
        self.imageAlt = alt
    }

    /// Creates help that has text only.
    public init(stringLiteral value: String) {
        self.init(text: value)
    }

    /// Help that shows an image.
    ///
    /// - Parameters:
    ///   - name: A package resource file name such as `"folds.svg"`, or an absolute `http://` or
    ///     `https://` address.
    ///   - alt: A description of the image.
    public static func image(_ name: String, alt: String? = nil) -> ParameterHelp {
        ParameterHelp(image: name, alt: alt)
    }

    /// Help that has text only.
    public static func text(_ text: String) -> ParameterHelp {
        ParameterHelp(text: text)
    }

    /// Whether there is nothing to show: no text and no image.
    internal var isEmpty: Bool {
        (text ?? "").isEmpty && (image ?? "").isEmpty
    }

    /// The help, or nil if it has nothing to show.
    internal var nonEmpty: ParameterHelp? {
        isEmpty ? nil : self
    }
}

extension ParameterHelp: Encodable {
    private enum CodingKeys: String, CodingKey {
        case text, image, alt
    }

    public func encode(to encoder: any Encoder) throws {
        var container = encoder.container(keyedBy: CodingKeys.self)
        if let text, !text.isEmpty { try container.encode(text, forKey: .text) }
        if let image, !image.isEmpty { try container.encode(image, forKey: .image) }
        if let imageAlt, !imageAlt.isEmpty { try container.encode(imageAlt, forKey: .alt) }
    }
}

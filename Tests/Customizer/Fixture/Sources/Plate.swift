import Cadova
import Foundation

// In a file of its own, so that its "Width" is a parameter apart from the spacer's in main.swift:
// a parameter is identified by its file and label
enum Corners: String, ParameterChoice {
    case square, rounded
}

struct Plate: Geometry3D {
    @Parameter("Width", in: 10...100, step: 1, unit: "mm", description: "Width of the plate")
    var width = 40.0

    @Parameter("Thick", description: "Make the plate 6 mm thick instead of 3")
    var thick = false

    @Parameter("Corners", description: "Corner style")
    var corners = Corners.rounded

    // Read from a resource, to test that a customizer has the package's resources
    static let depth: Double = {
        let url = Bundle.module.url(forResource: "plate-depth", withExtension: "txt")!
        return Double(try! String(contentsOf: url, encoding: .utf8).trimmingCharacters(in: .whitespacesAndNewlines))!
    }()

    var body: any Geometry3D {
        let plate = Rectangle(x: width, y: Self.depth).aligned(at: .center)
        // A model's own prints, which the page passes on to the browser's console
        let _ = print("Building a plate \(Int(width)) mm wide")

        // The corner radius is only a parameter when the corners are rounded
        let outline: any Geometry2D
        switch corners {
        case .rounded:
            @Parameter("Corner radius", in: 1...8, step: 0.5, unit: "mm") var radius = 3.0
            outline = plate.rounded(radius: radius)
        case .square:
            outline = plate
        }

        // Holes are 8 mm apart and keep clear of the ends, so how many fit follows the width: four at
        // the default width, and none on the narrowest plates, a range of a single value
        @Parameter("Holes", in: 0...Int((width - 8) / 8), unit: "pcs", description: "Number of holes along the middle")
        var holes = 2

        outline
            .subtracting {
                (0..<holes).mapUnion { index in
                    Circle(radius: 2).translated(x: (Double(index) - Double(holes - 1) / 2) * 8)
                }
            }
            .extruded(height: thick ? 6 : 3)
    }
}

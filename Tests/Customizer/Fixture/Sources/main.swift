import Cadova
import Foundation

await Project {
    Metadata(title: "Test Parts", description: "Parts for testing the web customizer.", author: "Test Author", license: "MIT")

    await Model("plate") {
        Metadata(title: "Test Plate", description: "A plate with holes.")
        Plate()
    }

    // Has a parameter with the same label as one of the plate's, which is still its own since the
    // plate's is declared in another file, and no title of its own
    await Model("spacer") {
        @Parameter("Width", in: 10...60, step: 1, description: "Diameter in millimeters")
        var width = 20.0

        @Parameter("Height", in: 1...20, step: 1, description: "Height in millimeters")
        var height = 5.0

        // A color to choose, to test the color picker
        @Parameter("Color") var color = Color(red: 0.2, green: 0.4, blue: 0.8)

        // A material, to test that the viewer shows it
        Cylinder(diameter: width, height: height)
            .withMaterial(color: color, metallicness: 0.5, roughness: 0.3)
    }

    // In a group, which a customizer's menu lists it under
    await Group("extras") {
        // Declared for the whole group, so both its models have it and share its value
        @Parameter("Thickness", in: 1...5, step: 0.5, unit: "mm") var thickness = 1.5

        await Model("washer") {
            @Parameter("Diameter", in: 5...30, step: 1, unit: "mm") var diameter = 12.0
            // A description of several lines with a link, which depends on a parameter, and a
            // license of its own
            Metadata(
                title: "Washer",
                description: "A washer \(Int(diameter)) mm across.\nMore at https://example.com/washers.",
                license: "CC0"
            )
            Circle(diameter: diameter)
                .subtracting { Circle(diameter: diameter / 2) }
                .extruded(height: thickness)
        }

        // Named like the spacer above, and without a title, so its tab has to name its group
        await Model("spacer") {
            @Parameter("Size", in: 5...30, step: 1, unit: "mm") var size = 10.0
            Box(x: size, y: size, z: thickness)
        }
    }
}
